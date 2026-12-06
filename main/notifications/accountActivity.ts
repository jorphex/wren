import { observedActivityLabels } from '../../resources/domain/activity/labels'
import type { ActivityEntry } from '../store/state'
import { formatAlertBody, formatAlertTitle, showWalletActivityAlert } from './walletActivity'

const incomingActions = new Set(['received', 'received-token'])

export function notifyObservedActivity(entry: ActivityEntry) {
  if (!entry.observed || entry.chainId === undefined || entry.observed.action === 'token-event') return false
  const action =
    entry.outcome === 'failed'
      ? 'Transaction failed'
      : entry.observed.action === 'received-token'
        ? 'Received tokens'
        : observedActivityLabels[entry.observed.action]
  const outsideWren = entry.observed.source === 'external' && !incomingActions.has(entry.observed.action)
  return showWalletActivityAlert(
    entry,
    {
      title: formatAlertTitle(action, entry.chainId),
      body: formatAlertBody({
        account: entry.account,
        origin: entry.origin,
        hash: entry.observed.hash,
        outsideWren
      })
    },
    { chainId: entry.chainId, hash: entry.observed.hash, blockTime: entry.completedAt }
  )
}
