import { notifyObservedActivity } from '../notifications/accountActivity'
import log from 'electron-log'
import store from '../store'
import chains from '../chains'
import { requireStoreAction } from '../store/action'
import { createAccountActivityRPC } from './rpc'
import type { ApprovalHistoryRequest, HistoryRequest, HistoryResult } from './historySchema'
import { createAccountActivityScanner } from './scanner'
import { createActivityTokenDiscovery } from './tokenDiscovery'
import TokenLoader from '../externalData/inventory/tokens'
import { tokenApprovals } from '../tokenApprovals/runtime'
import {
  activityTransactionReferenceForOperation,
  type ActivityTransactionReference
} from '../store/state/types/activityTransactionReference'
import { isNetworkConnected } from '../../resources/utils/chains'
import type { ActivityEntry, Chain, Token } from '../store/state'
import type { OperationLifecycle } from '../store/state/types/operationLifecycle'
import type { WalletCallBatch } from '../store/state/types/walletCallBatch'
import type { AccountActivityCursors } from '../store/state/types/accountActivity'

const rpc = createAccountActivityRPC(chains)
const tokenLoader = new TokenLoader()
const accounts = () => Object.keys(store('main.accounts') || {}).map((a) => a.toLowerCase())
const networks = () =>
  (Object.values(store('main.networks.ethereum') || {}) as Chain[]).filter(
    (chain) => chain.on && isNetworkConnected(chain)
  )

let scanner: ReturnType<typeof createAccountActivityScanner> | undefined
let generation = 0
let timer: ReturnType<typeof setTimeout> | undefined
let enabled = false
function start() {
  if (enabled) return
  enabled = true
  const current = ++generation
  const active = () => enabled && generation === current
  const isTrackedToken = (chainId: number, account: string, token: string) => {
    const known: Token[] = store('main.tokens.known', account) || []
    const custom: Token[] = store('main.tokens.custom') || []
    return [...known, ...custom].some(
      ({ chainId: chain, address }) => chain === chainId && address.toLowerCase() === token
    )
  }
  const tokenDiscovery = createActivityTokenDiscovery({
    rpc,
    active,
    isAccountTracked: (account) => accounts().includes(account),
    isTrackedToken,
    isExcludedToken: (chainId, token) =>
      tokenLoader.getDiscoveryExclusions([chainId]).some(({ address }) => address.toLowerCase() === token),
    catalogToken: (chainId, token) =>
      tokenLoader.getTokens([chainId]).find(({ address }) => address.toLowerCase() === token),
    retainTokenBalance: (account, balance) => {
      if (!active() || !networks().some((chain) => chain.id === balance.chainId)) return
      if (!accounts().includes(account)) return
      requireStoreAction('setBalances')(account, [balance])
      requireStoreAction('addKnownTokens')(account, [balance])
      requireStoreAction('accountTokensUpdated')(account)
    }
  })
  const currentScanner = createAccountActivityScanner({
    rpc,
    tokenApprovals,
    accounts,
    isTrackedToken,
    onObservedTokens: (chainId, tokens) => tokenDiscovery.enqueue(chainId, tokens),
    retainVerifiedTokenGain: (entry) => {
      if (!active() || !networks().some((chain) => chain.id === entry.chainId)) return false
      const entries: ActivityEntry[] = store('main.activity') || []
      const current = entries.find(({ id }) => id === entry.id)
      if (
        current?.outcome !== 'confirmed' ||
        current.observed?.action !== 'token-event' ||
        current.observed.blockHash !== entry.observed?.blockHash ||
        current.account !== entry.account ||
        current.chainId !== entry.chainId ||
        current.observed.hash !== entry.observed?.hash
      )
        return false
      requireStoreAction('recordActivity')(entry)
      return true
    },
    active,
    cursor: (chainId) => ((store('main.accountActivityCursors') || {}) as AccountActivityCursors)[chainId],
    clearedAt: () => store('main.activityClearedAt') || 0,
    localActivity: (chainId, hash) => {
      const references = Object.values(
        (store('main.activityTransactionReferences') || {}) as Record<string, ActivityTransactionReference>
      )
      const batches = (store('main.walletCallBatches') || {}) as Record<string, WalletCallBatch>
      for (const operation of Object.values(
        (store('main.operationLifecycles') || {}) as Record<string, OperationLifecycle>
      )) {
        if (operation.chainId !== chainId) continue
        const reference = activityTransactionReferenceForOperation(operation, batches)
        if (reference) references.push(reference)
      }
      return references.find(
        (reference) => reference.chainId === chainId && reference.transactions.some((tx) => tx.hash === hash)
      )
    },
    commit: (chainId, cursor, entries, reorgAfter, approvals) => {
      if (!active() || !networks().some((chain) => chain.id === chainId))
        throw new Error('Activity network disconnected')
      const currentAccounts = accounts()
      const clearedAt = store('main.activityClearedAt') || 0
      requireStoreAction('commitAccountActivity')(
        chainId,
        cursor.incomingTokens
          ? {
              ...cursor,
              incomingTokens: cursor.incomingTokens.filter(
                (ref) => currentAccounts.includes(ref.account) && ref.timestamp > clearedAt
              )
            }
          : cursor,
        entries.filter((entry) => currentAccounts.includes(entry.account)),
        reorgAfter,
        approvals
      )
    },
    commitHistory: (chainId, entries, approvals) => {
      if (!active() || !networks().some((chain) => chain.id === chainId))
        throw new Error('Activity network disconnected')
      requireStoreAction('commitHistoricalActivity')(entries, approvals)
    },
    notify: (entry) => {
      try {
        if (active()) notifyObservedActivity(entry)
      } catch {
        log.warn('Account activity notification unavailable')
      }
    }
  })
  scanner = currentScanner
  const run = async () => {
    let backlog = false
    // Sequential network scans bound RPC concurrency and keep endpoints independent.
    for (const chain of networks()) {
      if (!active()) break
      try {
        backlog = (await currentScanner.scan(chain.id)) || backlog
      } catch {
        if (active()) log.verbose('Account activity scan will retry', { chainId: chain.id })
      }
    }
    if (active()) {
      timer = setTimeout(() => void run(), backlog ? 1000 : 15000)
      timer.unref?.()
    }
  }
  void run()
}
function stop() {
  enabled = false
  scanner = undefined
  generation++
  clearTimeout(timer)
  timer = undefined
}
const unavailable: HistoryResult = { status: 'unavailable' }
const canSearch = (chainId: number) => networks().some((chain) => chain.id === chainId)
export default {
  start,
  stop,
  history: (request: HistoryRequest) =>
    canSearch(request.chainId) && scanner ? scanner.history(request) : unavailable,
  approvalHistory: (request: ApprovalHistoryRequest) =>
    canSearch(request.chainId) && scanner ? scanner.approvalHistory(request) : unavailable
}
