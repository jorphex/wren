import store from '../store'
import type { OperationLifecycle } from '../store/state/types/operationLifecycle'
import type { WalletCallBatch } from '../store/state/types/walletCallBatch'
import type { OperationLifecycleRpc } from '../operationLifecycle/rpc'
import { Header, height } from '../accountActivity/evidence'
import {
  formatAlertBody,
  formatAlertTitle,
  showWalletActivityAlert,
  walletAlertsEnabled
} from './walletActivity'

const pendingCopy = {
  'long-pending': {
    title: 'Transaction still pending',
    status: 'Still waiting for confirmation.',
    statusWithElapsed: (elapsed: string) => `Submitted ${elapsed} ago, still waiting for confirmation.`
  },
  'long-pending-broadcasting': {
    title: 'Checking transaction status',
    status: 'Waiting for network confirmation.',
    statusWithElapsed: (elapsed: string) => `Submitted ${elapsed} ago, waiting for network confirmation.`
  }
}

function formatPendingElapsed(createdAt: number, now = Date.now()): string {
  const minutes = Math.floor((now - createdAt) / 60_000)
  if (minutes < 1) return ''
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60
  return remainingMinutes > 0 ? `${hours}h ${remainingMinutes}m` : `${hours}h`
}

const minedTitles = {
  confirmed: 'Transaction confirmed',
  failed: 'Transaction failed',
  replaced: 'Transaction replaced'
}

type PendingOutcome = keyof typeof pendingCopy
export type MinedOutcome = keyof typeof minedTitles

export function notifyPendingWalletActivity(operation: OperationLifecycle, outcome: PendingOutcome) {
  const copy = pendingCopy[outcome]
  const elapsed = formatPendingElapsed(operation.createdAt)
  return showWalletActivityAlert(operation, {
    title: formatAlertTitle(copy.title, operation.chainId),
    body: formatAlertBody({
      account: operation.account,
      origin: operation.origin,
      status: elapsed ? copy.statusWithElapsed(elapsed) : copy.status
    })
  })
}

function receiptForAlert(operation: OperationLifecycle, outcome: MinedOutcome) {
  const receipt = operation.receipt
  if (receipt) return receipt.status === (outcome === 'confirmed' ? '0x1' : '0x0') ? receipt : undefined
  if (operation.replacement) {
    const replacement: OperationLifecycle | undefined = store(
      'main.operationLifecycles',
      operation.replacement.operationId
    )
    if (replacement?.account === operation.account && replacement.chainId === operation.chainId)
      return replacement.receipt
  }
  if (!operation.walletCalls) return
  const batches: Record<string, WalletCallBatch> = store('main.walletCallBatches') || {}
  const batch = Object.values(batches).find(
    (batch) =>
      batch.operationId === operation.walletCalls?.batchOperationId &&
      batch.account === operation.account &&
      Number(BigInt(batch.chainId)) === operation.chainId &&
      batch.callCount === 1
  )
  const singleReceipt = batch?.transactions[0]?.receipt
  if (singleReceipt?.status === (outcome === 'confirmed' ? '0x1' : '0x0')) return singleReceipt
  return undefined
}

const AlertBlock = Header.pick({ number: true, hash: true, timestamp: true })

export function notifyMinedWalletActivity(
  rpc: OperationLifecycleRpc,
  operation: OperationLifecycle,
  outcome: MinedOutcome
) {
  if (!walletAlertsEnabled()) return false
  const receipt = receiptForAlert(operation, outcome)
  if (!receipt) return false
  const { chainId } = operation
  const show = (blockTime: number) =>
    showWalletActivityAlert(
      { ...operation, outcome: operation.state, completedAt: operation.updatedAt },
      {
        title: formatAlertTitle(minedTitles[outcome], chainId),
        body: formatAlertBody({
          account: operation.account,
          origin: operation.origin,
          hash: receipt.transactionHash
        })
      },
      { chainId, hash: receipt.transactionHash, blockTime }
    )
  if ('blockTime' in receipt && receipt.blockTime !== undefined) return show(receipt.blockTime)
  return rpc(chainId, 'eth_getBlockByNumber', [receipt.blockNumber, false]).then((result) => {
    const block = AlertBlock.parse(result)
    if (block.hash !== receipt.blockHash || block.number !== receipt.blockNumber) return false
    return show(height(block.timestamp) * 1000)
  })
}
