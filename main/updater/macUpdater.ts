import { autoUpdater as nativeUpdater } from 'electron'
import { MacUpdater, type ResolvedUpdateFileInfo, type UpdateDownloadedEvent } from 'electron-updater'
import type { EventEmitter } from 'node:events'
import type { ReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { Server } from 'node:http'

const nativeEvents = ['error', 'update-downloaded'] as const
const emitter: EventEmitter = nativeUpdater
const nativeStartTimeout = 30_000
const nativeVerifyTimeout = 180_000
const ignoreUnboundError = () => {}

export function createMacUpdater() {
  let closed = false
  let installRequested = false
  let requestedZip: string | undefined
  let installTimeout: ReturnType<typeof setTimeout> | undefined
  let stopStaging: (() => void) | undefined
  const stopped = new Promise<[]>((resolve) => {
    stopStaging = () => resolve([])
  })
  // A queued native error can arrive even after the last wrapper has closed.
  if (!emitter.listeners('error').includes(ignoreUnboundError)) emitter.on('error', ignoreUnboundError)
  // The pinned SDK has no dispose hook for Squirrel's listeners or loopback server.
  const before = nativeEvents.map((event) => new Set(emitter.rawListeners(event)))
  const updater = new MacUpdater()
  nativeEvents.forEach((event, index) => {
    for (const listener of emitter.rawListeners(event)) {
      if (before[index]?.has(listener)) continue
      emitter.removeListener(event, listener as () => void)
    }
  })

  // Native failures carry no feed identity. Only the current attempt's deadline can fail an asynchronous install.
  const waitForNativeUpdate = (timeout: number, message: string) => {
    clearTimeout(installTimeout)
    installTimeout = setTimeout(() => {
      installRequested = false
      updater.emit('error', new Error(message))
    }, timeout)
    installTimeout.unref()
  }

  // Native completions are global. Install only the ZIP served for this restart request.
  const onDownloaded = (_event: unknown, _notes: string, _name: string, _date: Date, url: string) => {
    if (!installRequested || !requestedZip || url !== requestedZip) return
    installRequested = false
    waitForNativeUpdate(nativeStartTimeout, 'macOS did not restart to install the selected update')
    try {
      nativeUpdater.quitAndInstall()
    } catch (error) {
      clearTimeout(installTimeout)
      updater.emit('error', error instanceof Error ? error : new Error(String(error)))
    } finally {
      updater['closeServerIfExists']()
    }
  }
  nativeUpdater.on('update-downloaded', onDownloaded)

  const stageDownload = updater['updateDownloaded'].bind(updater)
  updater['updateDownloaded'] = async (file: ResolvedUpdateFileInfo, event: UpdateDownloadedEvent) => {
    if (closed) return []
    const size = file.info.size ?? (await stat(event.downloadedFile)).size
    if (closed) return []
    const staged = stageDownload({ ...file, info: { ...file.info, size } }, event)
    // With file size supplied, the SDK creates the server before reaching its first await.
    const server: Server = updater['server']
    server.on('request', (request, response) => {
      if (response.statusCode !== 200 || !request.url || !/^\/[a-f0-9]+\.zip$/.test(request.url)) return
      response.on('unpipe', (archive: ReadStream) => {
        if (!response.writableFinished) archive.destroy()
      })
      if (!installRequested || requestedZip || updater['server'] !== server) return
      const address = server.address()
      // The SDK registers its handler first. Squirrel verifies the accepted ZIP before reporting completion.
      if (address && typeof address !== 'string') {
        requestedZip = `http://127.0.0.1:${address.port}${request.url}`
        waitForNativeUpdate(nativeVerifyTimeout, 'macOS did not verify the selected update in time')
      }
    })
    return Promise.race([staged, stopped])
  }

  return {
    updater,
    quitAndInstall() {
      if (closed || !updater['server']?.listening) throw new Error('The staged update is unavailable')
      installRequested = true
      requestedZip = undefined
      waitForNativeUpdate(nativeStartTimeout, 'macOS did not stage the selected update in time')
      try {
        nativeUpdater.checkForUpdates()
      } catch (error) {
        installRequested = false
        clearTimeout(installTimeout)
        throw error
      }
    },
    close() {
      if (closed) return
      closed = true
      installRequested = false
      clearTimeout(installTimeout)
      stopStaging?.()
      nativeUpdater.removeListener('update-downloaded', onDownloaded)
      updater['closeServerIfExists']()
      updater['server']?.closeAllConnections()
    }
  }
}
