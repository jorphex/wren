import log from 'electron-log'
import EventEmitter from 'events'
import { request as httpRequest, type IncomingMessage, type RequestOptions } from 'node:http'
import { request as httpsRequest } from 'node:https'

import type { Session } from 'electron'
import { AppImageUpdater, AppUpdater, CancellationToken, NsisUpdater } from 'electron-updater'
import { ElectronHttpExecutor } from 'electron-updater/out/electronHttpExecutor'
import { HttpExecutor } from 'builder-util-runtime'
import { externalAllowed } from '../externalServices'
import { Domain, create as createDomain } from 'domain'
import { createMacUpdater } from './macUpdater'

interface VersionInfo {
  version: string
}

class ProxiedMetadataExecutor extends ElectronHttpExecutor {
  override createRequest(options: RequestOptions, receive: (response: Electron.IncomingMessage) => void) {
    const request = super.createRequest(options, (response: Electron.IncomingMessage) => {
      receive(response)
      // The SDK settles these responses from the headers alone.
      if (response.statusCode === 404 || response.statusCode === 204) request.abort()
    })
    return request
  }
}

type MetadataRequest = { abort(): void; end(data?: Buffer): void }

class MetadataHttpExecutor extends HttpExecutor<MetadataRequest> {
  constructor(
    private readonly session: Session,
    private readonly chromium: ElectronHttpExecutor
  ) {
    super()
  }

  override createRequest(options: RequestOptions, receive: (response: IncomingMessage) => void) {
    const request = options.protocol === 'http:' ? httpRequest : httpsRequest
    return request({ ...options, agent: false }, (response) => {
      receive(response)
      if (!response.listenerCount('data')) response.destroy()
    })
  }

  override async doApiRequest(
    options: RequestOptions,
    token: CancellationToken,
    processRequest: Parameters<HttpExecutor<MetadataRequest>['doApiRequest']>[2],
    redirectCount = 0
  ) {
    const headers = options.headers
    const protocol = options.protocol ?? 'https:'
    const port = options.port ? `:${options.port}` : ''
    // The SDK can use a Host header to replace the destination for Chromium requests.
    const url = `${protocol}//${options.hostname}${port}${options.path || '/'}`
    const route =
      options.hostname && !(headers && 'Host' in headers) && !token.cancelled
        ? await this.session.resolveProxy(url).catch(() => undefined)
        : undefined
    if (route !== 'DIRECT') return this.chromium.doApiRequest(options, token, processRequest, redirectCount)

    // On Node the SDK follows redirects from the response and reuses this counter.
    return super.doApiRequest(options, token, processRequest, redirectCount + 1)
  }
}

export default class AutoUpdater extends EventEmitter {
  private readonly electronAutoUpdater: AppUpdater
  private readonly macUpdater: ReturnType<typeof createMacUpdater> | undefined
  private readonly domain: Domain
  private readonly metadataCancellationToken = new CancellationToken()

  private downloadCancellationToken: CancellationToken | undefined
  private closed = false
  private installing = false

  constructor() {
    super()

    // due to some bugs in the library, electron-updater can sometimes throw uncaught exceptions, so wrap these calls in a domain
    // in order to not interrupt application execution and make Wren crash
    this.domain = createDomain()

    this.domain.on('error', (err) => {
      if (this.closed) return
      log.error('Unhandled auto updater error', err)

      this.emit('error', err)
      this.close()
    })

    if (process.platform === 'darwin') this.macUpdater = createMacUpdater()
    this.electronAutoUpdater =
      this.macUpdater?.updater || (process.platform === 'win32' ? new NsisUpdater() : new AppImageUpdater())
    const session = this.electronAutoUpdater.netSession
    session.webRequest.onBeforeRequest({ urls: ['https://*/*', 'http://*/*'] }, (_details, callback) =>
      callback({ cancel: !externalAllowed('updates') })
    )
    // Use Node for direct metadata requests so cancellation closes the socket before headers as well.
    const { httpExecutor } = this.electronAutoUpdater as AppUpdater & { httpExecutor: ElectronHttpExecutor }
    const chromium = new ProxiedMetadataExecutor((authInfo, callback) =>
      this.electronAutoUpdater.emit('login', authInfo, callback)
    )
    const metadataTransport = new MetadataHttpExecutor(session, chromium)
    httpExecutor.request = async (options, sdkToken, data) => {
      const token = new CancellationToken(this.metadataCancellationToken)
      const onCancel = () => token.cancel()
      if (sdkToken?.cancelled || !externalAllowed('updates')) token.cancel()
      else sdkToken?.once('cancel', onCancel)
      try {
        return await token.createPromise<string | null>((resolve, reject) => {
          metadataTransport.request(options, token, data).then(resolve, reject)
        })
      } finally {
        sdkToken?.removeListener('cancel', onCancel)
        token.dispose()
      }
    }

    this.electronAutoUpdater.logger = log
    this.electronAutoUpdater.allowPrerelease = false
    this.electronAutoUpdater.autoDownload = false
    this.electronAutoUpdater.autoInstallOnAppQuit = false

    this.electronAutoUpdater.on('error', (err: Error, message?: string) => {
      // Checks and downloads report errors through their own promises.
      if (this.closed || !this.installing || message?.startsWith('Cannot check for updates:')) return
      this.installing = false
      this.emit('error', new Error(message || err.message || ''))
    })

    this.electronAutoUpdater.on('checking-for-update', () => {
      log.verbose('Performing automatic check for updates', {
        allowPrerelease: this.electronAutoUpdater.allowPrerelease
      })
    })

    this.electronAutoUpdater.on('update-available', (res: VersionInfo) => {
      log.debug('Auto updater detected update available', { res })
      this.emit('update-available', { version: res.version, location: 'auto' })
    })

    this.electronAutoUpdater.on('update-not-available', (res) => {
      log.debug('Auto updater detected update not available', { res })
      this.emit('update-not-available', res)
    })

    this.electronAutoUpdater.on('update-downloaded', (res) => {
      if (this.closed || !this.downloadCancellationToken) return
      this.downloadCancellationToken.dispose()
      this.downloadCancellationToken = undefined

      log.debug('Update downloaded', { res })
      this.emit('update-downloaded', res.version)
    })
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.electronAutoUpdater.logger = null
    this.metadataCancellationToken.cancel()
    this.cancelDownload()
    this.macUpdater?.close()

    this.domain.exit()

    this.emit('exit')
    this.removeAllListeners()
  }

  async checkForUpdates() {
    if (this.closed) return
    this.domain.run(async () => {
      try {
        const result = await this.electronAutoUpdater.checkForUpdates()

        if (!this.closed && !result) {
          this.electronAutoUpdater.emit('update-not-available', {
            version: '',
            files: [],
            sha512: '',
            path: '',
            releaseDate: ''
          })
        }
      } catch (e) {
        // in case of failure an error is emitted, but for some reason an exception is also thrown
        // so handle that promise rejection here
        if (!this.closed) {
          log.warn('Auto updater failed to check for updates', e)
          this.emit('check-error', e)
        }
      }
    })
  }

  async downloadUpdate(): Promise<void> {
    return this.domain.run(async () => {
      try {
        this.downloadCancellationToken = new CancellationToken()
        await this.electronAutoUpdater.downloadUpdate(this.downloadCancellationToken)
      } catch (e) {
        log.warn('Auto updater failed to download update', e)

        this.cancelDownload()
        if (!this.closed) this.emit('error', e)
      }
    })
  }

  async quitAndInstall() {
    if (this.closed || this.installing) return
    this.installing = true
    try {
      if (this.macUpdater) this.macUpdater.quitAndInstall()
      else this.electronAutoUpdater.quitAndInstall()
    } catch (error) {
      this.electronAutoUpdater.emit('error', error instanceof Error ? error : new Error(String(error)))
    }
  }

  private cancelDownload() {
    log.debug('Auto update download cancel')

    if (this.downloadCancellationToken) {
      log.verbose('Canceling auto update download')

      this.downloadCancellationToken.cancel()
      this.downloadCancellationToken.dispose()
      this.downloadCancellationToken = undefined
    }
  }
}
