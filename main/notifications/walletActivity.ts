import { Notification } from 'electron'
import store from '../store'
import { requireStoreAction } from '../store/action'
import type { ActivityEntry } from '../store/state'
import windows from '../windows'
import { openBlockExplorer } from '../windows/explorer'
import {
  ACTIVITY_ALERT_MAX_AGE_MS,
  isRecentActivityBlock
} from '../../resources/domain/activity/notifications'

export type MinedAlert = { chainId: number; hash: string; blockTime: number }
type Target = Pick<ActivityEntry, 'id' | 'account'> & Partial<Pick<ActivityEntry, 'outcome' | 'completedAt'>>

const activeNotifications = new Set<Notification>()
const minedAlerts = new Map<string, number>()
const MAX_ACTIVE_NOTIFICATIONS = 128

export const walletAlertsEnabled = () =>
  Notification?.isSupported?.() &&
  store('main.transactionNotifications') !== false &&
  !windows.isAnyWrenVisible()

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
    if (!store('main.accounts', target.account)) return
    const opened = mined && openBlockExplorer({ id: mined.chainId, type: 'ethereum' }, mined.hash)
    if (opened) void opened.catch(() => openActivity(target))
    else openActivity(target)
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
