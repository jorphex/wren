import updater from '../../../main/updater'
import AutoUpdater from '../../../main/updater/autoUpdater'
import manualCheck from '../../../main/updater/manualCheck'
import { openExternal } from '../../../main/windows/window'

let mockBadge
const mockUpdater = () => AutoUpdater.mock.results.at(-1).value

jest.mock('../../../main/store', () => (path) => {
  if (path === 'main.updater.dontRemind') return []
  if (path === 'view.badge.type') return mockBadge.type
  if (path === 'view.badge.version') return mockBadge.version
})
jest.mock('../../../main/store/action', () => ({
  requireStoreAction: () => (type, version) => {
    mockBadge = { type, version }
  }
}))
jest.mock('../../../main/windows/window', () => ({ openExternal: jest.fn() }))
jest.mock('../../../main/externalServices', () => ({
  externalAllowed: () => true,
  externalRequestSignal: () => new AbortController().signal
}))
jest.mock('../../../main/updater/manualCheck', () => jest.fn())
jest.mock('../../../main/updater/autoUpdater', () => {
  const { EventEmitter } = require('node:events')
  return jest.fn(() => {
    const instance = Object.assign(new EventEmitter(), {
      checkForUpdates: jest.fn(),
      downloadUpdate: jest.fn().mockResolvedValue(undefined),
      quitAndInstall: jest.fn()
    })
    instance.close = () => {
      instance.emit('exit')
      instance.removeAllListeners()
    }
    return instance
  })
})

function offer(version) {
  mockUpdater().emit('update-available', { version, location: 'auto' })
}

beforeEach(() => {
  mockBadge = { type: '' }
  updater.checkForAutoUpdate()
})

afterEach(() => updater.disable())

it('keeps the verified download version ready across overlapping checks and repeated Get update', async () => {
  const auto = mockUpdater()
  offer('0.1.15')
  updater.fetchUpdate('0.1.15')
  offer('0.1.16')
  auto.emit('update-not-available')
  auto.emit('check-error', new Error('A delayed check failed'))
  updater.checkForAutoUpdate()
  updater.fetchUpdate('0.1.15')
  expect(auto.checkForUpdates).toHaveBeenCalledTimes(1)
  expect(auto.downloadUpdate).toHaveBeenCalledTimes(1)
  expect(manualCheck).not.toHaveBeenCalled()

  auto.emit('update-downloaded', '0.1.15')
  await Promise.resolve()
  expect(mockBadge).toEqual({ type: 'updateReady', version: '0.1.15' })
  offer('0.1.16')
  updater.fetchUpdate('0.1.15')
  expect(mockBadge).toEqual({ type: 'updateReady', version: '0.1.15' })
  updater.quitAndInstall('0.1.16')
  expect(auto.quitAndInstall).not.toHaveBeenCalled()
  updater.quitAndInstall('0.1.15')
  expect(auto.quitAndInstall).toHaveBeenCalledTimes(1)
})

it('offers the interrupted download again after the updater restarts', async () => {
  const old = mockUpdater()
  offer('0.1.15')
  updater.fetchUpdate('0.1.15')
  updater.stop(true)
  updater.checkForAutoUpdate()
  const current = mockUpdater()
  offer('0.1.15')
  old.emit('update-downloaded', '0.1.15')
  await Promise.resolve()
  expect(mockBadge).toEqual({ type: 'updateAvailable', version: '0.1.15' })
  expect(updater.updateReady).toBe(false)
  updater.fetchUpdate('0.1.15')
  expect(current.downloadUpdate).toHaveBeenCalledTimes(1)
})

it('waits for a fresh offer after the SDK that owned it stops', () => {
  offer('0.1.15')
  updater.stop(true)
  expect(mockBadge.type).toBe('')
  updater.checkForAutoUpdate()
  updater.fetchUpdate('0.1.15')
  expect(mockUpdater().downloadUpdate).not.toHaveBeenCalled()
  offer('0.1.15')
  updater.fetchUpdate('0.1.15')
  expect(mockUpdater().downloadUpdate).toHaveBeenCalledTimes(1)
})

it('replaces a failed automatic offer with the same version on the manual release page', async () => {
  const version = '0.1.15'
  const location = 'https://example.test/release'
  manualCheck.mockResolvedValueOnce({ version, location })
  offer(version)
  mockUpdater().emit('check-error', new Error('The automatic check failed'))
  expect(mockBadge.type).toBe('')
  await Promise.resolve()

  expect(mockBadge).toEqual({ type: 'updateAvailable', version })
  updater.fetchUpdate('0.1.15')
  expect(mockUpdater().downloadUpdate).not.toHaveBeenCalled()
  expect(openExternal).toHaveBeenCalledWith(location)
})

it('updates the offer when a previously shown version returns and ignores the old button', () => {
  const auto = mockUpdater()
  offer('0.1.15')
  offer('0.1.16')
  offer('0.1.15')

  expect(mockBadge).toEqual({ type: 'updateAvailable', version: '0.1.15' })
  updater.fetchUpdate('0.1.16')
  expect(auto.downloadUpdate).not.toHaveBeenCalled()
  updater.fetchUpdate('0.1.15')
  expect(auto.downloadUpdate).toHaveBeenCalledTimes(1)
})

it('discards a staged download for a different version', async () => {
  const auto = mockUpdater()
  manualCheck.mockResolvedValueOnce(undefined)
  offer('0.1.16')
  updater.fetchUpdate('0.1.16')
  auto.emit('update-downloaded', '0.1.15')
  await Promise.resolve()

  expect(mockBadge.type).toBe('')
  expect(updater.updateReady).toBe(false)
  updater.quitAndInstall('0.1.15')
  updater.quitAndInstall('0.1.16')
  expect(auto.quitAndInstall).not.toHaveBeenCalled()
})
