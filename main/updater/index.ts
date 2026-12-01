import log from 'electron-log'

import store from '../store'
import { requireStoreAction } from '../store/action'
import { openExternal } from '../windows/window'
import AutoUpdater from './autoUpdater'
import manualCheck from './manualCheck'
import { externalAllowed, externalRequestSignal } from '../externalServices'

export interface VersionUpdate {
  version: string
  location: string
}

const isMac = process.platform === 'darwin'
const isWindows = process.platform === 'win32'

const UPDATE_INTERVAL = parseInt(process.env['UPDATE_INTERVAL'] || '') || 60 * 60_000
const useAutoUpdater = isMac || isWindows

class Updater {
  private autoUpdater: AutoUpdater | undefined

  // this will only be set if an upgrade-eligible version is found
  private availableUpdate = ''
  private availableVersion = ''
  private downloading = false
  private installerReady = false

  private setupCheck: NodeJS.Timeout | undefined
  private pendingCheck: NodeJS.Timeout | undefined
  private handledVersions = new Set<string>()

  start() {
    log.verbose('Starting updater', { useAutoUpdater })

    const enabled = externalAllowed('updates')
    this.stopUpdates(enabled)
    if (!enabled || this.installerReady) return

    const check = useAutoUpdater ? () => this.checkForAutoUpdate() : () => this.checkForManualUpdate()

    this.setupCheck = setTimeout(() => {
      check()
      this.pendingCheck = setInterval(check, UPDATE_INTERVAL)
    }, 10_000)
  }

  stop(preserveInstaller = false) {
    log.verbose('Stopping updater')

    this.stopUpdates(preserveInstaller)
  }

  disable() {
    this.stopUpdates()
    this.installerReady = false
    this.handledVersions.clear()
    this.clearOffer()
  }

  get updateReady() {
    return this.installerReady
  }

  fetchUpdate(version: string) {
    if (!externalAllowed('updates') || this.downloading || this.installerReady) return
    if (
      version !== this.availableVersion ||
      store('view.badge.type') !== 'updateAvailable' ||
      store('view.badge.version') !== version
    )
      return
    if (this.availableUpdate === 'auto') {
      const autoUpdater = this.autoUpdater
      if (!autoUpdater) {
        log.warn(`update ${this.availableVersion} is asking to be downloaded but autoUpdater is not running!`)
        return
      }

      log.info(`Downloading update for version ${this.availableVersion}`)

      this.downloading = true
      this.clearUpdateBadge()
      void autoUpdater.downloadUpdate().finally(() => {
        if (this.autoUpdater !== autoUpdater || !this.downloading) return
        this.downloading = false
        requireStoreAction('updateBadge')('updateAvailable', version)
      })
    } else if (this.availableUpdate.startsWith('https')) {
      log.verbose(`Opening release page for version ${this.availableVersion}`)
      const location = this.availableUpdate
      this.dismissUpdate()
      openExternal(location)
    }
  }

  canInstall(version: string) {
    return (
      Boolean(this.autoUpdater) &&
      this.installerReady &&
      version === this.availableVersion &&
      externalAllowed('updates')
    )
  }

  quitAndInstall(version: string) {
    if (!this.canInstall(version) || !this.autoUpdater) return
    log.info(`Quitting, will install ${version} on restart`)
    this.autoUpdater.quitAndInstall()
  }

  dismissUpdate() {
    log.verbose('Dismissed update', { version: this.availableVersion })
    if (this.availableVersion) this.handledVersions.add(this.availableVersion)
    this.clearOffer()
  }

  private clearOffer() {
    this.availableUpdate = ''
    this.availableVersion = ''
    this.clearUpdateBadge()
  }

  private clearUpdateBadge() {
    if (['updateAvailable', 'updateReady', 'updateDeferred'].includes(String(store('view.badge.type')))) {
      requireStoreAction('updateBadge')('')
    }
  }

  private stopUpdates(preserveInstaller = false) {
    if (this.setupCheck) {
      clearTimeout(this.setupCheck)
      this.setupCheck = undefined
    }

    if (this.pendingCheck) {
      clearInterval(this.pendingCheck)
      this.pendingCheck = undefined
    }

    if (this.autoUpdater && !(preserveInstaller && this.installerReady)) {
      this.downloading = false
      if (this.availableUpdate === 'auto') this.clearOffer()
      this.autoUpdater.close()
      this.autoUpdater = undefined
    }
  }

  private updateAvailable(version: string, location: string) {
    if (this.downloading || this.installerReady) return
    if (this.handledVersions.has(version) || store('main.updater.dontRemind').includes(version)) {
      this.clearOffer()
      return
    }
    this.availableVersion = version
    this.availableUpdate = location
    if (store('view.badge.type') !== 'updateAvailable' || store('view.badge.version') !== version) {
      requireStoreAction('updateBadge')('updateAvailable', version)
    }
  }

  // an update has been downloaded and is ready to be installed
  private readyForInstall(version: string) {
    this.downloading = false
    this.installerReady = true
    this.availableVersion = version

    requireStoreAction('updateBadge')('updateReady', this.availableVersion)
  }

  private checkForAutoUpdate() {
    if (!externalAllowed('updates') || this.downloading || this.installerReady) return
    log.debug('Doing automatic check for app update')

    const switchToManualUpdate = () => {
      if (this.availableUpdate === 'auto') this.clearOffer()
      this.checkForManualUpdate()
    }

    const handleAutoError = (err: Error) => {
      if (this.downloading || this.installerReady) {
        this.downloading = false
        this.installerReady = false
        this.autoUpdater?.close()
      }
      log.warn('Automatic update failed, checking manually', err)
      switchToManualUpdate()
    }

    if (!this.autoUpdater) {
      this.autoUpdater = new AutoUpdater()

      this.autoUpdater.on('update-available', (update: VersionUpdate) => {
        const { version, location } = update

        log.info('Auto check found available update', { version, location })

        this.updateAvailable(version, location)
      })

      this.autoUpdater.on('update-not-available', () => {
        if (this.downloading || this.installerReady) return
        log.info('No available updates found by auto check, checking manually')
        switchToManualUpdate()
      })

      this.autoUpdater.on('check-error', () => {
        if (!this.downloading && !this.installerReady) switchToManualUpdate()
      })

      this.autoUpdater.on('update-downloaded', (version: string) => {
        if (!this.downloading) return
        if (version !== this.availableVersion) {
          handleAutoError(new Error('The downloaded version does not match the selected update'))
          return
        }
        log.info('Auto check update downloaded and ready for install')
        this.readyForInstall(version)
      })

      this.autoUpdater.on('error', handleAutoError)

      this.autoUpdater.on('exit', () => {
        log.verbose('Auto updater exited')
        this.autoUpdater = undefined
      })
    }

    this.autoUpdater.checkForUpdates()
  }

  private async checkForManualUpdate() {
    const signal = externalRequestSignal('updates')
    if (signal.aborted) return
    log.debug('Checking for app update manually')

    try {
      const update = await manualCheck({ prereleaseTrack: false, signal })
      if (signal.aborted) return

      if (!update) {
        log.info('Manual check found no updates')
      } else {
        const { version, location } = update
        log.debug('Manual check found available update', { version, location })

        this.updateAvailable(version, location)
      }
    } catch (e) {
      if (!signal.aborted) log.error('Error performing manual check for updates', e)
    }
  }
}

export default new Updater()
