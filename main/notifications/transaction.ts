import store from '../store'
import type { OperationLifecycle } from '../store/state/types/operationLifecycle'
import type { WalletCallBatch } from '../store/state/types/walletCallBatch'
import type { OperationLifecycleRpc } from '../operationLifecycle/rpc'
import { Header, height } from '../accountActivity/evidence'
import { showWalletActivityAlert, walletAlertsEnabled } from './walletActivity'

const pendingCopy = {
  'long-pending': {
    title: 'Wallet activity still pending',
    body: 'Wren is still checking a submitted wallet activity.'
  },
  'long-pending-broadcasting': {
    title: 'Wallet activity broadcast status unknown',
    body: 'Wren is checking whether a signed wallet activity was broadcast.'
  }
}

const minedTitles = {
  confirmed: 'Transaction confirmed',
  failed: 'Transaction failed',
  replaced: 'Transaction replaced'
}

type PendingOutcome = keyof typeof pendingCopy
export type MinedOutcome = keyof typeof minedTitles

export function notifyPendingWalletActivity(operation: OperationLifecycle, outcome: PendingOutcome) {
  return showWalletActivityAlert(operation, pendingCopy[outcome])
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
      { title: minedTitles[outcome], body: store('main.networks.ethereum', chainId, 'name') || '' },
      { chainId, hash: receipt.transactionHash, blockTime }
    )
  if ('blockTime' in receipt && receipt.blockTime !== undefined) return show(receipt.blockTime)
  return rpc(chainId, 'eth_getBlockByNumber', [receipt.blockNumber, false]).then((result) => {
    const block = AlertBlock.parse(result)
    if (block.hash !== receipt.blockHash || block.number !== receipt.blockNumber) return false
    return show(height(block.timestamp) * 1000)
  })
}
