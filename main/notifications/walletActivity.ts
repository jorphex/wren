import { Notification } from 'electron'
import store from '../store'
import { requireStoreAction } from '../store/action'
import type { ActivityEntry } from '../store/state'
import windows from '../windows'
import {
  ACTIVITY_ALERT_MAX_AGE_MS,
  isRecentActivityBlock
} from '../../resources/domain/activity/notifications'
import { getOriginDisplayName } from '../../resources/domain/origin'
import { isWatchOnlyAccountType } from '../../resources/domain/signer'

export type MinedAlert = { chainId: number; hash: string; blockTime: number }
type Target = Pick<ActivityEntry, 'id' | 'account'> & Partial<Pick<ActivityEntry, 'outcome' | 'completedAt'>>

const activeNotifications = new Set<Notification>()
const minedAlerts = new Map<string, number>()
const MAX_ACTIVE_NOTIFICATIONS = 128

export const walletAlertsEnabled = () =>
  Notification?.isSupported?.() &&
  store('main.transactionNotifications') !== false &&
  !windows.isAnyWrenVisible()

export function formatShortHex(value: string | undefined): string {
  if (!value || value.length < 14) return ''
  return `${value.slice(0, 6)}…${value.slice(-4)}`
}

export function isWatchOnlyAccount(account: string): boolean {
  const accountState = store('main.accounts', account)
  return Boolean(accountState && isWatchOnlyAccountType(accountState.lastSignerType))
}

function notificationAccountLabel(account: string, outsideWren = false): string {
  const name = store('main.accounts', account, 'name')
  const base = typeof name === 'string' && name.trim() ? name.trim() : formatShortHex(account)
  if (!base) return ''
  if (isWatchOnlyAccount(account)) return `${base} (Watch)`
  return outsideWren ? `${base} (outside Wren)` : base
}

function notificationNetworkName(chainId: number): string {
  const name = store('main.networks.ethereum', chainId, 'name')
  return typeof name === 'string' ? name.trim() : ''
}

function notificationOriginLabel(origin: string | undefined): string {
  if (!origin || origin === 'wren:external') return ''
  const display = getOriginDisplayName(origin)
  return display && display !== 'Unknown origin' ? display : ''
}

export function formatAlertTitle(action: string, chainId: number): string {
  const network = notificationNetworkName(chainId)
  return network ? `${action} on ${network}` : action
}

export function formatAlertBody({
  account,
  origin,
  hash,
  status,
  outsideWren = false
}: {
  account: string
  origin?: string | undefined
  hash?: string | undefined
  status?: string | undefined
  outsideWren?: boolean | undefined
}): string {
  const who = notificationAccountLabel(account, outsideWren)
  const app = notificationOriginLabel(origin)
  const firstLine = who && app ? `${who} via ${app}` : who || app
  const secondLine = status || formatShortHex(hash)
  return [firstLine, secondLine].filter(Boolean).join('\n')
}

function openActivity({ account, id }: Target) {
  if (!store('main.accounts', account)) return
  requireStoreAction('showAccountActivity')(account, id)
  windows.showTray()
}

export function showWalletActivityAlert(
  target: Target,
  options: { title: string; body: string },
  mined?: MinedAlert
) {
  if (!walletAlertsEnabled() || !store('main.accounts', target.account)) return false
  const entries: ActivityEntry[] = store('main.activity') || []
  if (
    !entries.some(
      ({ id, account, outcome, completedAt }) =>
        id === target.id &&
        account === target.account &&
        (!target.outcome || outcome === target.outcome) &&
        (target.completedAt === undefined || completedAt === target.completedAt)
    )
  )
    return false

  const now = Date.now()
  if (mined && (!isRecentActivityBlock(mined.blockTime, now) || !/^0x[0-9a-f]{64}$/u.test(mined.hash)))
    return false
  const key = mined && `${mined.chainId}:${mined.hash}`
  for (const [hash, shownAt] of minedAlerts) {
    if (now - shownAt > ACTIVITY_ALERT_MAX_AGE_MS) minedAlerts.delete(hash)
  }
  if (key && minedAlerts.has(key)) return false

  if (activeNotifications.size >= MAX_ACTIVE_NOTIFICATIONS) {
    const oldest = activeNotifications.values().next().value
    if (oldest) {
      activeNotifications.delete(oldest)
      oldest.close()
    }
  }
  const notification = new Notification(options)
  const release = () => activeNotifications.delete(notification)
  notification.once('close', release)
  notification.once('failed', release)
  notification.once('click', () => {
    release()
    openActivity(target)
  })
  activeNotifications.add(notification)
  try {
    notification.show()
  } catch {
    release()
    return false
  }
  if (key) minedAlerts.set(key, now)
  return true
}
