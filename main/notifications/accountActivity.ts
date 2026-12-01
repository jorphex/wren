import store from '../store'
import { observedActivityLabels } from '../../resources/domain/activity/labels'
import type { ActivityEntry } from '../store/state'
import { showWalletActivityAlert } from './walletActivity'

export function notifyObservedActivity(entry: ActivityEntry) {
  if (!entry.observed || entry.chainId === undefined || entry.observed.action === 'token-event') return false
  return showWalletActivityAlert(
    entry,
    {
      title:
        entry.outcome === 'failed' ? 'Transaction failed' : observedActivityLabels[entry.observed.action],
      body: store('main.networks.ethereum', entry.chainId, 'name') || ''
    },
    { chainId: entry.chainId, hash: entry.observed.hash, blockTime: entry.completedAt }
  )
}
