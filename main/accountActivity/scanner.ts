import { createHash } from 'crypto'
import { decodeLocalCalldata } from '../inspector/localDecode'
import { parseSimulationEffects, type SimulationEffect } from '../transaction/effects'
import { parseErc20ApprovalIntent } from '../../resources/domain/transaction/allowance'
import { PERMIT2_ADDRESS } from '../signatures/permit2'
import { parsePermit2Approval, permit2GrantTopics, supportsPermit2Approvals } from '../tokenApprovals/permit2'
import type {
  ObservedApprovalEvent,
  ObservedTokenApprovalCall,
  TokenApprovalsService
} from '../tokenApprovals/service'
import type { TokenApprovalObservation } from '../../resources/domain/tokenApprovals'
import { ACTIVITY_RETENTION_MS, type ActivityEntry } from '../store/state/types/activity'
import { ACTIVITY_HISTORY_BLOCKS, APPROVAL_HISTORY_BLOCKS } from '../../resources/domain/activity/history'
import { isRecentActivityBlock } from '../../resources/domain/activity/notifications'
import { hasVerifiedTokenGain, tokenMovements, verifiedWethAction, type Transfer } from './assetEvidence'
import type { ObservedTokenCandidate } from './tokenDiscovery'
import type { ApprovalHistoryRequest, HistoryRequest, HistoryResult } from './historySchema'
import {
  approvalFilter,
  Header,
  height,
  hex,
  readBlocks,
  readEventCandidates,
  readLogs,
  readReceipt,
  topicFor,
  type ActivityRpc
} from './evidence'
import {
  INCOMING_TOKEN_REFERENCE_TTL,
  MAX_INCOMING_TOKEN_REFERENCES,
  type AccountActivityCursor,
  type IncomingTokenReference,
  type ObservedActivity
} from '../store/state/types/accountActivity'

export const ACTIVITY_BLOCK_BATCH = 20
export const ACTIVITY_CONFIRMATION_DEPTH = 2
const ADDRESS = /^0x[0-9a-f]{40}$/u
export function observedActivityId(chainId: number, account: string, hash: string) {
  const digest = createHash('sha256').update(`${chainId}:${account}:${hash}`).digest('hex').slice(0, 32)
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20)}`
}
type LocalActivity = { account: string; origin: string }
type ApprovalEffect = ObservedApprovalEvent['effect']
type TokenGain = { entry: ActivityEntry & { observed: ObservedActivity }; gains: Array<[string, bigint]> }
type TokenProof = TokenGain & {
  rpc: ActivityRpc
  block: { number: string; hash: string; parentHash: string }
}
type ScanPurpose =
  | { kind: 'live'; notified: string[]; incoming: (ref: IncomingTokenReference) => void; cutoff: number }
  | { kind: 'history'; limit: number; approvalsOnly: boolean }

const MAX_HISTORY_TRANSACTIONS = 100
const MAX_ACTIVE_TOKEN_PROOFS = 2
const MAX_QUEUED_TOKEN_PROOFS = 16
export interface ActivityScannerDependencies {
  rpc: (chainId: number, method: string, params: readonly unknown[]) => Promise<unknown>
  accounts: () => string[]
  isTrackedToken?: (chainId: number, account: string, token: string) => boolean
  retainVerifiedTokenGain?: (entry: ActivityEntry) => boolean
  onObservedTokens?: (chainId: number, tokens: ObservedTokenCandidate[]) => void
  cursor: (chainId: number) => AccountActivityCursor | undefined
  localActivity: (chainId: number, hash: string) => LocalActivity | undefined
  commit: (
    chainId: number,
    cursor: AccountActivityCursor,
    entries: ActivityEntry[],
    reorgAfter?: number,
    approvals?: TokenApprovalObservation[]
  ) => void
  commitHistory?: (chainId: number, entries: ActivityEntry[], approvals?: TokenApprovalObservation[]) => void
  tokenApprovals?: TokenApprovalsService
  notify: (entry: ActivityEntry) => void
  clearedAt: () => number
  active: () => boolean
}

export function createAccountActivityScanner(deps: ActivityScannerDependencies) {
  const running = new Set<number>()
  const isTrackedToken = deps.isTrackedToken
  const tokenProofQueue: TokenProof[] = []
  let activeTokenProofs = 0
  const chainRpc = (chainId: number) => {
    const check = () => {
      if (!deps.active()) throw new Error('Activity scanner stopped')
    }
    return async (method: string, params: readonly unknown[]) => {
      check()
      const value = await deps.rpc(chainId, method, params)
      check()
      return value
    }
  }

  async function verifyIncomingToken({ rpc, block, entry, gains }: TokenProof) {
    try {
      if (!(await hasVerifiedTokenGain(rpc, block, entry.account, gains))) return
      if (!isRecentActivityBlock(entry.completedAt) || entry.completedAt <= deps.clearedAt()) return
      const header = Header.parse(await rpc('eth_getBlockByNumber', [block.number, false]))
      if (header.hash !== block.hash || header.number !== block.number) return
      if (!isRecentActivityBlock(entry.completedAt) || entry.completedAt <= deps.clearedAt()) return
      const verified = { ...entry, observed: { ...entry.observed, action: 'received-token' as const } }
      if (deps.retainVerifiedTokenGain?.(verified)) deps.notify(verified)
    } catch {
      // Activity already retains the original event when optional proof is unavailable.
    } finally {
      activeTokenProofs--
      startTokenProofs()
    }
  }

  function startTokenProofs() {
    while (activeTokenProofs < MAX_ACTIVE_TOKEN_PROOFS && tokenProofQueue.length) {
      const job = tokenProofQueue.shift()!
      if (
        !deps.active() ||
        !isRecentActivityBlock(job.entry.completedAt) ||
        job.entry.completedAt <= deps.clearedAt()
      )
        continue
      activeTokenProofs++
      void verifyIncomingToken(job)
    }
  }

  async function scan(chainId: number): Promise<boolean> {
    if (running.has(chainId) || !deps.active()) return false
    running.add(chainId)
    const rpc = chainRpc(chainId)
    const acceptApproval = deps.tokenApprovals?.captureObservationGuard()
    const commit = (
      cursor: AccountActivityCursor,
      entries: ActivityEntry[],
      reorgAfter?: number,
      approvals: ObservedTokenApprovalCall[] = [],
      events: ObservedApprovalEvent[] = []
    ) => {
      if (deps.tokenApprovals) {
        deps.tokenApprovals.commitActivity(
          chainId,
          approvals.filter((call) => acceptApproval?.(call.from)),
          reorgAfter,
          (observations) => deps.commit(chainId, cursor, entries, reorgAfter, observations),
          events.filter(({ effect }) => acceptApproval?.(effect.owner))
        )
      } else deps.commit(chainId, cursor, entries, reorgAfter)
    }
    try {
      const accounts = [
        ...new Set(
          deps
            .accounts()
            .map((a) => a.toLowerCase())
            .filter((a) => ADDRESS.test(a))
        )
      ].slice(0, 500)
      if (!accounts.length) return false
      const head = height(await rpc('eth_blockNumber', []))
      const safeHead = Math.max(0, head - ACTIVITY_CONFIRMATION_DEPTH)
      let cursor = deps.cursor(chainId)
      if (!cursor) {
        const initial = Header.parse(await rpc('eth_getBlockByNumber', [hex(safeHead), false]))
        if (height(initial.number) !== safeHead) throw new Error('Activity baseline block mismatch')
        commit(
          {
            number: safeHead,
            hash: initial.hash,
            history: [],
            watchFrom: Object.fromEntries(accounts.map((a) => [a, head + 1])),
            notified: []
          },
          []
        )
        return false
      }
      cursor = {
        ...cursor,
        watchFrom: Object.fromEntries(accounts.map((a) => [a, cursor!.watchFrom[a] ?? head + 1]))
      }
      // Validate the last committed block before accepting more evidence.
      const canonical = Header.parse(await rpc('eth_getBlockByNumber', [hex(cursor.number), false]))
      if (height(canonical.number) !== cursor.number) throw new Error('Activity checkpoint block mismatch')
      if (canonical.hash !== cursor.hash) {
        let ancestor: { number: number; hash: string } | undefined
        for (const previous of [...cursor.history].reverse()) {
          const block = Header.parse(await rpc('eth_getBlockByNumber', [hex(previous.number), false]))
          if (height(block.number) === previous.number && block.hash === previous.hash) {
            ancestor = previous
            break
          }
        }
        // For a deeper reorg, replay from the earliest monitored address baseline.
        if (!ancestor) {
          const number = Math.max(
            0,
            Math.min(safeHead, ...Object.values(cursor.watchFrom).map((start) => start - 1))
          )
          const block = Header.parse(await rpc('eth_getBlockByNumber', [hex(number), false]))
          if (height(block.number) !== number) throw new Error('Activity rewind block mismatch')
          ancestor = { number, hash: block.hash }
        }
        cursor = {
          ...cursor,
          ...ancestor,
          history: cursor.history.filter((b) => b.number < ancestor!.number),
          ...(cursor.incomingTokens && {
            incomingTokens: cursor.incomingTokens.filter((ref) => ref.blockNumber <= ancestor!.number)
          })
        }
        commit(cursor, [], ancestor.number)
      }
      commit(cursor, [])
      const cutoff = Math.max(deps.clearedAt(), Date.now() - INCOMING_TOKEN_REFERENCE_TTL)
      const incomingReferenceKey = ({ account, token }: IncomingTokenReference) => `${account}:${token}`
      const incoming = new Map(
        (cursor.incomingTokens || [])
          .filter(
            (ref) =>
              ref.blockNumber <= cursor!.number && accounts.includes(ref.account) && ref.timestamp > cutoff
          )
          .map((ref) => [incomingReferenceKey(ref), ref])
      )
      const end = Math.min(safeHead, cursor.number + ACTIVITY_BLOCK_BATCH)
      const blocks = await readBlocks(rpc, cursor.number + 1, end, cursor.hash)
      const eligible = accounts.filter((account) => end >= cursor!.watchFrom[account]!)
      const candidates = await readEventCandidates(rpc, blocks, eligible, chainId)
      for (const evidence of candidates) {
        const number = height(evidence.block.number)
        const watched = accounts.filter((account) => number >= cursor!.watchFrom[account]!)
        if (watched.length && evidence.partial) throw new Error('Activity event evidence unavailable')
        const { entries, approvals, events, notifications, notified, tokenGains, observedTokens } =
          await materialize(rpc, chainId, evidence, watched, {
            kind: 'live',
            notified: cursor.notified,
            cutoff,
            incoming: (ref) => {
              const key = incomingReferenceKey(ref)
              incoming.delete(key)
              incoming.set(key, ref)
              if (incoming.size > MAX_INCOMING_TOKEN_REFERENCES) {
                const oldest = incoming.keys().next().value
                if (oldest) incoming.delete(oldest)
              }
            }
          })
        const block = evidence.block
        // Recheck the block after collecting receipts/logs to avoid committing a replaced block.
        const verified = Header.parse(await rpc('eth_getBlockByNumber', [hex(number), false]))
        if (verified.hash !== block.hash || height(verified.number) !== number)
          throw new Error('Activity block changed during scan')
        cursor = {
          ...cursor,
          number,
          hash: block.hash,
          history: [...cursor.history, { number: cursor.number, hash: cursor.hash }].slice(-12),
          notified: [...notified].slice(-1000),
          ...(cursor.incomingTokens || incoming.size ? { incomingTokens: [...incoming.values()] } : {})
        }
        const clearedAt = deps.clearedAt()
        commit(
          cursor,
          entries.filter((entry) => entry.completedAt > clearedAt),
          undefined,
          approvals,
          events
        )
        for (const entry of notifications) if (entry.completedAt > clearedAt) deps.notify(entry)
        if (observedTokens.length) deps.onObservedTokens?.(chainId, observedTokens)
        for (const proof of tokenGains) {
          if (tokenProofQueue.length >= MAX_QUEUED_TOKEN_PROOFS) break
          if (proof.gains.length) tokenProofQueue.push({ ...proof, rpc, block })
        }
        startTokenProofs()
      }
      return cursor.number < safeHead
    } finally {
      running.delete(chainId)
    }
  }
  async function materialize(
    rpc: ReturnType<typeof chainRpc>,
    chainId: number,
    evidence: Awaited<ReturnType<typeof readEventCandidates>>[number],
    watched: string[],
    purpose: ScanPurpose
  ) {
    const { block, hashes, receipts } = evidence
    const number = height(block.number)
    const transactions = new Map(block.transactions.map((tx) => [tx.hash, tx]))
    const watchedSet = new Set(watched)
    const approvalsOnly = purpose.kind === 'history' && purpose.approvalsOnly
    const candidates = new Set(
      approvalsOnly
        ? []
        : block.transactions
            .filter((tx) => watchedSet.has(tx.from) || (tx.to && watchedSet.has(tx.to)))
            .map(({ hash }) => hash)
    )
    if (watched.length) hashes.forEach((hash) => candidates.add(hash))
    const historical = purpose.kind === 'history'
    const limit = historical ? purpose.limit : candidates.size
    const selected = [...candidates].slice(0, limit)
    let partial = evidence.partial || selected.length < candidates.size
    const timestamp = height(block.timestamp) * 1000
    if (!Number.isSafeInteger(timestamp)) throw new Error('Invalid activity timestamp')
    const recent = !historical && isRecentActivityBlock(timestamp)
    const verifyTokens = recent && isTrackedToken && deps.retainVerifiedTokenGain
    const events: ObservedApprovalEvent[] = []
    const entries: ActivityEntry[] = []
    const observedTokens: ObservedTokenCandidate[] = []
    const observedTokenKeys = new Set<string>()
    const approvals: ObservedTokenApprovalCall[] = []
    const notifications: ActivityEntry[] = []
    const tokenCandidates: TokenGain[] = []
    const movementTransactions = new Map<string, string | null>()
    const notified = new Set(historical ? [] : purpose.notified)
    for (const hash of selected) {
      const tx = transactions.get(hash)
      let receipt
      try {
        if (!tx) throw new Error('Activity log transaction missing from block')
        receipt = receipts?.get(hash) ?? (await readReceipt(rpc, block, hash))
      } catch (error) {
        if (!historical) throw error
        partial = true
        continue
      }
      const effects =
        receipt.status === '0x1' ? receipt.logs.flatMap((log) => parseSimulationEffects([log]).effects) : []
      const approvalEffects: ApprovalEffect[] = effects.filter((effect) => effect.type !== 'transfer')
      if (receipt.status === '0x1') {
        for (const log of receipt.logs) {
          const permit2 = parsePermit2Approval(chainId, log)
          if (permit2) approvalEffects.push(permit2)
        }
      }
      const watchedApprovals = approvalEffects.filter((effect) => watchedSet.has(effect.owner))
      for (const effect of new Map(
        watchedApprovals.map((effect) => [JSON.stringify(effect), effect])
      ).values())
        events.push({ effect, hash })
      if (approvalsOnly) continue
      const local = deps.localActivity(chainId, hash)
      const decoded =
        tx.input.length <= 524290 ? decodeLocalCalldata(tx.input) : { status: 'unavailable' as const }
      if (
        receipt.status === '0x1' &&
        tx.to &&
        !historical &&
        watchedSet.has(tx.from) &&
        local?.account !== tx.from &&
        parseErc20ApprovalIntent(tx.input) &&
        !approvalEffects.some(
          (effect) => effect.type === 'approval' && effect.standard === 'erc721' && effect.token === tx.to
        )
      ) {
        approvals.push({ from: tx.from, to: tx.to, data: tx.input, hash })
      }
      for (const account of watched) {
        const transfers = effects.filter(
          (e): e is Transfer => e.type === 'transfer' && (e.from === account || e.to === account)
        )
        const movements = verifyTokens ? tokenMovements(account, transfers) : undefined
        for (const token of movements?.keys() || []) {
          const key = `${account}:${token}`
          movementTransactions.set(key, movementTransactions.has(key) ? null : hash)
        }
        const approval = approvalEffects.some((effect) => effect.owner === account)
        if (!historical && timestamp > purpose.cutoff) {
          for (const effect of transfers) {
            if (
              effect.standard !== 'erc20' ||
              effect.to !== account ||
              effect.from === account ||
              !effect.amount ||
              effect.amount === '0'
            )
              continue
            const ref = {
              account,
              token: effect.token,
              blockHash: block.hash,
              blockNumber: number,
              timestamp
            }
            purpose.incoming(ref)
          }
        }
        if (local?.account === account) continue
        const observedTransaction = tx.from === account || tx.to === account || transfers.length > 0
        if (!observedTransaction && !approval) continue
        const outgoing = tx.from === account
        let action: ObservedActivity['action'] = 'call'
        const weth = outgoing && verifiedWethAction(chainId, tx, transfers)
        if (outgoing && tx.to === null) action = 'deploy'
        else if (weth) action = weth
        else if (outgoing && tx.input === '0x' && BigInt(tx.value) > 0n)
          action = tx.to === account ? 'transfer' : 'sent'
        else if (outgoing && decoded.status === 'decoded') {
          if (['approve', 'deposit', 'withdraw', 'redeem', 'mint'].includes(decoded.method))
            action = decoded.method as ObservedActivity['action']
          else if (decoded.method === 'setApprovalForAll') action = 'approve'
          else if (
            ['transfer', 'transferFrom', 'safeTransferFrom', 'safeBatchTransferFrom'].includes(decoded.method)
          )
            action = decoded.method === 'transfer' ? 'sent' : 'transfer'
        } else if (!outgoing && receipt.status === '0x1' && tx.to === account && BigInt(tx.value) > 0n)
          action = 'received'
        else if (!outgoing && transfers.length)
          action = transfers.some(
            (effect) =>
              effect.from === account &&
              effect.to !== account &&
              (effect.standard === 'erc721' || BigInt(effect.amount || '0') > 0n)
          )
            ? 'sent'
            : 'token-event'
        if (!observedTransaction) action = 'approve'
        if (timestamp <= deps.clearedAt() || (historical && timestamp < Date.now() - ACTIVITY_RETENTION_MS))
          continue
        const entry = {
          id: observedActivityId(chainId, account, hash),
          account,
          chainId,
          origin: local?.origin ?? 'wren:external',
          type: 'transaction',
          outcome: receipt.status === '0x1' ? 'confirmed' : 'failed',
          createdAt: timestamp,
          completedAt: timestamp,
          observed: {
            hash,
            from: tx.from,
            blockHash: block.hash,
            blockNumber: number,
            source: local ? 'wren' : 'external',
            action
          }
        } satisfies ActivityEntry
        entries.push(entry)
        if (entries.length > 500) entries.shift()
        if (action === 'token-event' && movements && !local && !watchedSet.has(tx.from) && isTrackedToken) {
          const gains = [...movements].filter(
            ([token, amount]) => amount > 0n && isTrackedToken(chainId, account, token)
          )
          if (gains.length) {
            if (tokenCandidates.length >= 500) tokenCandidates.shift()
            tokenCandidates.push({ entry, gains })
          }
        }
        if (!historical && receipt.status === '0x1' && movements) {
          let addedForTx = 0
          for (const [token, amount] of movements) {
            if (amount <= 0n || isTrackedToken?.(chainId, account, token)) continue
            const key = `${account}:${token}`
            if (observedTokenKeys.has(key) || observedTokens.length >= 32 || addedForTx >= 4) continue
            observedTokenKeys.add(key)
            observedTokens.push({ account, token })
            addedForTx++
          }
        }
        if (
          recent &&
          !local &&
          (outgoing || (!watchedSet.has(tx.from) && (action === 'received' || action === 'sent'))) &&
          !notified.has(hash)
        ) {
          notifications.push(entry)
          if (notifications.length > 1000) notifications.shift()
          notified.add(hash)
        }
      }
    }
    // A block delta can only be attached to a single transaction for an account and token.
    const retained = new Set(entries.map(({ id }) => id))
    const tokenGains = tokenCandidates
      .filter(({ entry }) => retained.has(entry.id))
      .map(({ entry, gains }) => ({
        entry,
        gains: gains
          .filter(([token]) => movementTransactions.get(`${entry.account}:${token}`) === entry.observed.hash)
          .slice(0, 4)
      }))
    return {
      entries,
      approvals,
      events,
      notifications,
      tokenGains,
      observedTokens,
      notified,
      partial,
      inspected: selected.length
    }
  }

  async function lookupHistory(
    { account, chainId, before, token }: ApprovalHistoryRequest,
    kind: 'activity' | 'approvals',
    lookup: (
      rpc: ReturnType<typeof chainRpc>,
      owner: string,
      from: number,
      to: number
    ) => Promise<{
      entries: ActivityEntry[]
      events: ObservedApprovalEvent[]
      matches: number
      blocks: number
      partial: boolean
      lastHash?: string | undefined
    }>
  ): Promise<HistoryResult> {
    const blockLimit = kind === 'approvals' && token ? APPROVAL_HISTORY_BLOCKS : ACTIVITY_HISTORY_BLOCKS
    const owner = account.toLowerCase()
    const commitHistory = deps.commitHistory
    const knownAccount = () => deps.accounts().some((address) => address.toLowerCase() === owner)
    if (!commitHistory || !deps.active() || !knownAccount()) return { status: 'unavailable' }
    if (running.has(chainId)) return { status: 'busy' }
    running.add(chainId)
    const rpc = chainRpc(chainId)
    const clearedAt = deps.clearedAt()
    const acceptsApproval = deps.tokenApprovals?.captureObservationGuard()
    try {
      const finalized = Header.parse(await rpc('eth_getBlockByNumber', ['finalized', false]))
      const to = Math.min(height(finalized.number), before === undefined ? Infinity : before - 1)
      if (to < 0) return { status: 'unavailable' }
      const from = Math.max(0, to - blockLimit + 1)
      const end =
        finalized.number === hex(to)
          ? finalized
          : Header.parse(await rpc('eth_getBlockByNumber', [hex(to), false]))
      if (height(end.number) !== to) return { status: 'unavailable' }
      const result = await lookup(rpc, owner, from, to)
      if (!result.blocks) return { status: 'unavailable' }
      const last = hex(from + result.blocks - 1)
      const canonical = Header.parse(await rpc('eth_getBlockByNumber', [last, false]))
      if (
        canonical.number !== last ||
        (last === end.number && canonical.hash !== end.hash) ||
        (result.lastHash && canonical.hash !== result.lastHash)
      )
        return { status: 'unavailable' }
      if (kind === 'activity' && clearedAt !== deps.clearedAt()) return { status: 'cleared' }
      if (!knownAccount()) return { status: 'unavailable' }
      if (deps.tokenApprovals) {
        const accepted = acceptsApproval?.(owner)
        if (!accepted && kind === 'approvals') return { status: 'cleared' }
        const events = accepted ? result.events : []
        deps.tokenApprovals.commitActivity(
          chainId,
          [],
          undefined,
          (observations) => commitHistory(chainId, result.entries, observations),
          events,
          true
        )
      } else commitHistory(chainId, result.entries)
      return {
        status: result.partial || result.blocks < to - from + 1 ? 'partial' : 'complete',
        from,
        to,
        blocks: result.blocks,
        matches: result.matches
      }
    } catch {
      return { status: 'unavailable' }
    } finally {
      running.delete(chainId)
    }
  }

  const blockHistory = (request: HistoryRequest, kind: 'activity' | 'approvals') =>
    lookupHistory(request, kind, async (rpc, owner, from, to) => {
      const approvalsOnly = kind === 'approvals'
      const entries: ActivityEntry[] = []
      const events: ObservedApprovalEvent[] = []
      let partial = false
      let remaining = MAX_HISTORY_TRANSACTIONS
      const blocks = await readBlocks(rpc, from, to, undefined, true)
      for (const evidence of await readEventCandidates(
        rpc,
        blocks,
        [owner],
        request.chainId,
        approvalsOnly
      )) {
        const result = await materialize(rpc, request.chainId, evidence, [owner], {
          kind: 'history',
          limit: remaining,
          approvalsOnly
        })
        remaining -= result.inspected
        entries.push(...result.entries)
        events.push(...result.events)
        partial ||= result.partial
      }
      return {
        entries,
        events,
        blocks: blocks.length,
        matches: approvalsOnly ? events.length : entries.length,
        partial,
        lastHash: blocks[blocks.length - 1]?.hash
      }
    })

  const history = (request: HistoryRequest) => blockHistory(request, 'activity')

  const approvalHistory = (request: ApprovalHistoryRequest) => {
    if (!request.token) return blockHistory(request, 'approvals')
    const token = request.token.toLowerCase()
    return lookupHistory(request, 'approvals', async (rpc, owner, from, to) => {
      const filter = {
        fromBlock: hex(from),
        toBlock: hex(to)
      }
      const lookups = [readLogs(rpc, { ...filter, address: token, topics: approvalFilter(owner) })]
      if (supportsPermit2Approvals(request.chainId)) {
        lookups.push(
          readLogs(rpc, {
            ...filter,
            address: PERMIT2_ADDRESS,
            topics: [permit2GrantTopics, topicFor(owner), topicFor(token)]
          })
        )
      }
      const results = await Promise.allSettled(lookups)
      if (results.every((result) => result.status === 'rejected'))
        throw new Error('Approval logs unavailable')
      const logs = results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
      const candidates = new Map(
        logs
          .sort((left, right) => {
            const a = BigInt(left.blockNumber)
            const b = BigInt(right.blockNumber)
            return a < b ? -1 : a > b ? 1 : 0
          })
          .map((log) => [`${log.transactionHash}:${log.blockHash}:${log.blockNumber}`, log])
      )
      const events: ObservedApprovalEvent[] = []
      let partial = candidates.size > 100 || results.some((result) => result.status === 'rejected')
      const headers = new Map<string, ReturnType<typeof Header.parse>>()
      for (const log of [...candidates.values()].slice(-100)) {
        try {
          const number = height(log.blockNumber)
          if (log.removed || number < from || number > to) throw new Error('Invalid approval log range')
          const header =
            headers.get(log.blockNumber) ??
            Header.parse(await rpc('eth_getBlockByNumber', [log.blockNumber, false]))
          if (header.number !== log.blockNumber || header.hash !== log.blockHash)
            throw new Error('Approval log block changed')
          headers.set(log.blockNumber, header)
          const receipt = await readReceipt(rpc, header, log.transactionHash)
          if (receipt.status !== '0x1') throw new Error('Approval transaction failed')
          const effects = receipt.logs.flatMap((entry) => parseSimulationEffects([entry]).effects)
          const approvals: ApprovalEffect[] = effects.filter(
            (effect): effect is Exclude<SimulationEffect, Transfer> =>
              effect.type !== 'transfer' && effect.owner === owner && effect.token === token
          )
          for (const entry of receipt.logs) {
            const permit2 = parsePermit2Approval(request.chainId, entry)
            if (permit2?.owner === owner && permit2.token === token) approvals.push(permit2)
          }
          if (!approvals.length) throw new Error('Approval log missing from receipt')
          const distinct = new Map(approvals.map((effect) => [JSON.stringify(effect), effect]))
          for (const effect of distinct.values()) events.push({ effect, hash: log.transactionHash })
        } catch {
          partial = true
        }
      }
      return { entries: [], events, blocks: to - from + 1, matches: events.length, partial }
    })
  }
  return { scan, history, approvalHistory }
}
