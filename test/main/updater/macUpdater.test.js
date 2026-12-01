import { autoUpdater } from 'electron'
import { once } from 'node:events'
import { mkdtempSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMacUpdater } from '../../../main/updater/macUpdater'

jest.mock('electron', () => {
  const { EventEmitter } = require('node:events')
  return {
    autoUpdater: Object.assign(new EventEmitter(), {
      setFeedURL: jest.fn(),
      checkForUpdates: jest.fn(),
      quitAndInstall: jest.fn()
    })
  }
})

jest.mock('electron-updater', () => {
  const { MacUpdater } = jest.requireActual('electron-updater')
  return {
    MacUpdater: class extends MacUpdater {
      constructor() {
        super(undefined, { version: '0.1.14' })
      }
    }
  }
})

jest.mock('node:fs/promises', () => ({ stat: jest.fn() }))

const file = { info: { size: 0 }, url: new URL('https://example.test/update.zip') }
const event = { downloadedFile: 'fixture.zip' }

const getResponse = (url, headers) =>
  new Promise((resolve, reject) => get(url, { headers, agent: false }, resolve).on('error', reject))

async function getBody(url, headers) {
  const response = await getResponse(url, headers)
  expect(response.statusCode).toBe(200)
  const chunks = []
  for await (const chunk of response) chunks.push(chunk)
  return Buffer.concat(chunks)
}

async function zipUrl() {
  const feed = autoUpdater.setFeedURL.mock.lastCall[0]
  return JSON.parse(await getBody(feed.url, feed.headers)).url
}

beforeEach(() => jest.useRealTimers())

it('detaches only its Squirrel listeners and stops serving the staged update', async () => {
  const other = jest.fn()
  autoUpdater.on('error', other)
  const first = createMacUpdater()
  let next
  try {
    first.updater.logger = null
    first.updater.autoInstallOnAppQuit = false
    await first.updater.updateDownloaded(file, event)
    expect(first.updater.server.listening).toBe(true)
    first.quitAndInstall()
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1)
    const closed = once(first.updater.server, 'close')
    first.close()
    await closed
    expect(first.updater.server.listening).toBe(false)
    expect(autoUpdater.listeners('error')).toContain(other)
    const errorListeners = autoUpdater.listeners('error')
    expect(autoUpdater.listenerCount('update-downloaded')).toBe(0)
    expect(autoUpdater.listenerCount('update-not-available')).toBe(0)

    next = createMacUpdater()
    next.updater.logger = null
    const active = jest.fn()
    next.updater.on('error', active)
    const failure = new Error('Fixture native error')
    expect(() => autoUpdater.emit('error', failure)).not.toThrow()
    expect(active).not.toHaveBeenCalled()
    expect(other).toHaveBeenCalledWith(failure)
    expect(autoUpdater.listeners('error')).toEqual(errorListeners)
  } finally {
    const closed = first.updater.server?.listening ? once(first.updater.server, 'close') : undefined
    first.close()
    await closed
    next?.close()
    autoUpdater.removeListener('error', other)
  }
})

it('does not create or announce a late loopback feed after closing', async () => {
  let finishStat
  stat.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishStat = resolve
      })
  )
  const lifecycle = createMacUpdater()
  const completion = lifecycle.updater.updateDownloaded({ ...file, info: {} }, event)
  lifecycle.close()
  finishStat({ size: 0 })
  await completion
  expect(autoUpdater.setFeedURL).not.toHaveBeenCalled()
  expect(lifecycle.updater.server).toBeUndefined()
})

it('settles staging when closed before the loopback listen callback', async () => {
  const lifecycle = createMacUpdater()
  lifecycle.updater.logger = null
  lifecycle.updater.autoInstallOnAppQuit = false
  const staging = lifecycle.updater.updateDownloaded(file, event)
  const server = lifecycle.updater.server
  const closed = once(server, 'close')
  lifecycle.close()
  await closed
  await expect(staging).resolves.toEqual([])
  expect(server.listening).toBe(false)
  expect(autoUpdater.setFeedURL).not.toHaveBeenCalled()
})

it('falls back if the current native installer never requests its ZIP', async () => {
  const lifecycle = createMacUpdater()
  const onError = jest.fn()
  lifecycle.updater.logger = null
  lifecycle.updater.autoInstallOnAppQuit = false
  lifecycle.updater.on('error', onError)
  try {
    await lifecycle.updater.updateDownloaded(file, event)
    jest.useFakeTimers()
    autoUpdater.emit('update-not-available')
    expect(onError).not.toHaveBeenCalled()

    lifecycle.quitAndInstall()
    autoUpdater.emit('update-not-available')
    autoUpdater.emit('error', new Error('A native error with no ZIP identity'))
    expect(onError).not.toHaveBeenCalled()
    jest.runOnlyPendingTimers()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.lastCall[0].message).toMatch('did not stage')
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
  } finally {
    lifecycle.close()
  }
})

it('installs only after native completion for the active restart ZIP', async () => {
  const handlers = []
  const update = { downloadedFile: __filename }
  const stagedFile = { ...file, info: { size: statSync(update.downloadedFile).size } }
  const stage = async () => {
    const lifecycle = createMacUpdater()
    handlers.push(lifecycle)
    lifecycle.updater.logger = null
    lifecycle.updater.autoInstallOnAppQuit = false
    await lifecycle.updater.updateDownloaded(stagedFile, update)
    return { ...lifecycle, url: await zipUrl() }
  }
  const complete = (url) => autoUpdater.emit('update-downloaded', {}, '', '', new Date(), url)

  try {
    const old = await stage()
    old.quitAndInstall()
    expect((await getBody(old.url)).length).toBe(stagedFile.info.size)
    old.close()

    const current = await stage()
    const currentError = jest.fn()
    current.updater.on('error', currentError)
    complete(old.url)
    current.quitAndInstall()
    autoUpdater.emit('update-not-available')
    autoUpdater.emit('error', new Error('A late failure from the previous download'))
    complete(old.url)
    complete(current.url)
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2)
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()

    expect((await getBody(current.url)).length).toBe(stagedFile.info.size)
    autoUpdater.emit('update-not-available')
    complete(old.url)
    complete(undefined)
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
    complete(current.url)
    complete(current.url)
    expect(autoUpdater.quitAndInstall).toHaveBeenCalledTimes(1)
    expect(currentError).not.toHaveBeenCalled()
  } finally {
    for (const handler of handlers) handler.close()
  }
})

it('allows native verification longer than feed startup and still bounds the wait', async () => {
  const lifecycle = createMacUpdater()
  lifecycle.updater.logger = null
  lifecycle.updater.autoInstallOnAppQuit = false
  const onError = jest.fn()
  lifecycle.updater.on('error', onError)
  const update = { downloadedFile: __filename }
  const size = statSync(update.downloadedFile).size

  try {
    await lifecycle.updater.updateDownloaded({ ...file, info: { size } }, update)
    const url = await zipUrl()
    jest.useFakeTimers()
    lifecycle.quitAndInstall()
    jest.advanceTimersByTime(25_000)
    expect((await getBody(url)).length).toBe(size)
    jest.advanceTimersByTime(30_000)
    expect(onError).not.toHaveBeenCalled()
    jest.runOnlyPendingTimers()
    expect(onError.mock.lastCall[0].message).toMatch('did not verify')
    autoUpdater.emit('update-downloaded', {}, '', '', new Date(), url)
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
  } finally {
    lifecycle.close()
  }
})

it('cuts off an active ZIP transfer and closes the archive when the updater stops', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'wren-updater-test-'))
  const lifecycle = createMacUpdater()
  const downloadedFile = join(directory, 'update.zip')
  try {
    const size = 16 * 1024 * 1024
    writeFileSync(downloadedFile, '')
    truncateSync(downloadedFile, size)
    lifecycle.updater.logger = null
    lifecycle.updater.autoInstallOnAppQuit = false
    await lifecycle.updater.updateDownloaded({ ...file, info: { size } }, { downloadedFile })
    const url = await zipUrl()
    lifecycle.quitAndInstall()

    const server = lifecycle.updater.server
    const archiveClosed = new Promise((resolve) => {
      server.once('request', (_request, response) => {
        response.once('unpipe', (archive) => {
          void once(archive, 'close', { signal: AbortSignal.timeout(1500) }).then(
            () => resolve(true),
            () => resolve(false)
          )
        })
      })
    })
    const response = await getResponse(url)
    expect(response.statusCode).toBe(200)
    await once(response, 'data')
    const disconnected = new Promise((resolve) => response.once('close', resolve))
    response.on('error', () => {})
    lifecycle.close()
    await disconnected
    expect(response.complete).toBe(false)
    expect(await archiveClosed).toBe(true)
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
  } finally {
    lifecycle.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
