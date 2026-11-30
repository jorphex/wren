import { createHash } from 'crypto'

import {
  MAX_TOKEN_APPROVAL_REFRESH,
  pruneObservedTokenApprovals,
  type TokenApprovalObservation,
  type TokenApprovalView
} from '../../resources/domain/tokenApprovals'
import { parseErc20ApprovalIntent } from '../../resources/domain/transaction/allowance'
import { parseRpcQuantity } from '../../resources/domain/transaction/quantity'
import { parseSimulationEffects, type SimulationEffect } from '../transaction/effects'
import {
  approvalRevocationFor,
  approvalRevocationTarget,
  readApprovalAuthority,
  revokeApprovalData
} from './authority'
import { parsePermit2Approval, type Permit2ApprovalEffect } from './permit2'
import { PERMIT2_ADDRESS } from '../signatures/permit2'

const ADDRESS = /^0x[0-9a-fA-F]{40}$/u
const ZERO = '0x0000000000000000000000000000000000000000'
const HASH = /^0x[0-9a-f]{64}$/u
const CHECK_LIFETIME_MS = 60_000
const RPC_DEADLINE_MS = 5_000

export type ObservedTokenApprovalCall = {
  from: string
  to: string
  data: string
  hash: string
}

export type ObservedApprovalEvent = {
  effect: Extract<SimulationEffect, { type: 'approval' | 'operator-approval' }> | Permit2ApprovalEffect
  hash: string
}

interface Dependencies {
  load(): unknown
  save(value: TokenApprovalObservation[]): void
  accounts(): readonly string[]
  chainEnabled(chainId: number): boolean
  rpc(chainId: number, method: string, params: unknown[]): Promise<unknown>
}

type Check = {
  observation: string
  status: 'current' | 'unavailable'
  amount?: string
  spender?: string
  permit2?: { expiration: number; expired: boolean; availableAmount: string }
  checkedAt: number
}

const identifier = (
  entry: Pick<TokenApprovalObservation, 'account' | 'chainId' | 'token' | 'spender' | 'kind' | 'tokenId'>
) => {
  const identity = entry.kind === 'nft-token' ? entry.tokenId : entry.spender
  return createHash('sha256')
    .update(
      `${entry.account}:${entry.chainId}:${entry.token}:${entry.kind ? `${entry.kind}:` : ''}${identity}`
    )
    .digest('hex')
}
const generation = (entry: TokenApprovalObservation) =>
  `${entry.transactionHash}:${entry.submittedTransactionHash || ''}:${entry.observedAt}`

export class TokenApprovalsService {
  private checks = new Map<string, Check>()
  private pending = new Map<string, Promise<void>>()
  private revisions = new Map<string, number>()
  private executions = new Map<string, string>()
  private historyRevisions = new Map<string, number>()
  private sequence = 0

  constructor(private dependencies: Dependencies) {}

  private version(entry: TokenApprovalObservation) {
    return `${generation(entry)}:${this.revisions.get(entry.id) || 0}:${this.historyRevisions.get(entry.account) || 0}`
  }

  private invalidate(id: string) {
    this.revisions.set(id, ++this.sequence)
    this.checks.delete(id)
  }

  private observations() {
    return pruneObservedTokenApprovals(this.dependencies.load()).filter(
      (entry) => identifier(entry) === entry.id
    )
  }

  private requireAccount(account: string) {
    if (
      !ADDRESS.test(account) ||
      !this.dependencies.accounts().some((saved) => saved.toLowerCase() === account.toLowerCase())
    ) {
      throw new Error('Account is unavailable')
    }
    return account.toLowerCase()
  }

  private mergeSubmitted(
    observations: TokenApprovalObservation[],
    transaction: { from?: unknown; to?: unknown; chainId?: unknown; data?: unknown },
    hash: unknown,
    source: 'submitted' | 'external' = 'submitted'
  ) {
    if (
      typeof transaction.from !== 'string' ||
      typeof transaction.to !== 'string' ||
      !ADDRESS.test(transaction.to) ||
      typeof hash !== 'string' ||
      !HASH.test(hash)
    )
      return observations
    const account = transaction.from.toLowerCase()
    if (!this.dependencies.accounts().some((saved) => saved.toLowerCase() === account)) return observations
    const chainId = Number(parseRpcQuantity(transaction.chainId))
    if (!Number.isSafeInteger(chainId) || chainId < 1 || !this.dependencies.chainEnabled(chainId))
      return observations
    const token = transaction.to.toLowerCase()
    if (source === 'submitted') {
      const revoking = observations.find(
        (entry) =>
          entry.kind &&
          entry.account === account &&
          entry.chainId === chainId &&
          approvalRevocationTarget(entry) === token &&
          revokeApprovalData(entry).toLowerCase() === transaction.data
      )
      if (revoking) {
        return this.upsert(
          observations,
          { ...revoking, transactionHash: hash, observedAt: Date.now() },
          source
        )
      }
    }
    const intent = parseErc20ApprovalIntent(transaction.data)
    if (!intent || intent.spender === ZERO) return observations
    return this.upsert(
      observations,
      {
        account,
        chainId,
        token,
        spender: intent.spender,
        transactionHash: hash,
        observedAt: Date.now()
      },
      source
    )
  }

  private upsert(
    observations: TokenApprovalObservation[],
    entry: Omit<TokenApprovalObservation, 'id'>,
    source: 'submitted' | 'external' | 'historical'
  ) {
    const hash = entry.transactionHash
    const id = identifier(entry)
    const previous = observations.find((item) => item.id === id)
    if (previous && (previous.transactionHash === hash || source === 'historical')) return observations
    // Catch-up may observe an older external call after a newer Wren submission.
    // Keep its hash so execution/reorg evidence still refreshes this pair after restart.
    const submittedTransactionHash =
      source === 'submitted' ? hash : previous?.submittedTransactionHash || previous?.transactionHash
    return pruneObservedTokenApprovals([
      { ...entry, id, ...(submittedTransactionHash ? { submittedTransactionHash } : {}) },
      ...observations.filter((item) => item.id !== id)
    ])
  }

  private mergeEvent(
    observations: TokenApprovalObservation[],
    chainId: number,
    { effect, hash }: ObservedApprovalEvent,
    historical: boolean
  ) {
    const account = effect.owner
    if (
      !HASH.test(hash) ||
      !this.dependencies.chainEnabled(chainId) ||
      !this.dependencies.accounts().some((saved) => saved.toLowerCase() === account)
    )
      return observations
    const operator = effect.type === 'operator-approval'
    const spender = operator ? effect.operator : effect.spender
    const nftToken = effect.type === 'approval' && effect.standard === 'erc721'
    if (spender === ZERO && !nftToken) return observations
    const entry = {
      account,
      chainId,
      token: effect.token,
      spender,
      transactionHash: hash,
      observedAt: Date.now(),
      ...(effect.type === 'permit2-approval' && { kind: 'permit2' as const }),
      ...(operator && { kind: 'nft-operator' as const }),
      ...(nftToken && { kind: 'nft-token' as const, tokenId: effect.tokenId })
    }
    if (nftToken && !entry.tokenId) return observations
    // A confirmed event resolves the ERC-20/ERC-721 approve selector collision.
    const retained = nftToken
      ? observations.filter(
          (candidate) =>
            candidate.kind ||
            candidate.id !== identifier({ account, chainId, token: entry.token, spender }) ||
            (candidate.transactionHash !== hash && candidate.submittedTransactionHash !== hash)
        )
      : observations
    const base = retained.length === observations.length ? observations : retained
    return this.upsert(base, entry, historical ? 'historical' : 'external')
  }

  private observationsChanged(previous: TokenApprovalObservation[]) {
    const observations = this.observations()
    const generations = new Map(previous.map((entry) => [entry.id, generation(entry)]))
    for (const entry of observations) {
      if (generations.get(entry.id) === generation(entry)) continue
      this.invalidate(entry.id)
      this.executions.delete(entry.id)
    }
    const retained = new Set(observations.map((item) => item.id))
    for (const key of this.checks.keys()) if (!retained.has(key)) this.checks.delete(key)
    for (const key of this.revisions.keys()) if (!retained.has(key)) this.revisions.delete(key)
    for (const key of this.executions.keys()) if (!retained.has(key)) this.executions.delete(key)
  }

  observeSubmitted(
    transaction: { from?: unknown; to?: unknown; chainId?: unknown; data?: unknown },
    hash: unknown
  ) {
    const previous = this.observations()
    const next = this.mergeSubmitted(previous, transaction, hash)
    if (next === previous) return
    this.dependencies.save(next)
    this.observationsChanged(previous)
  }

  captureObservationGuard() {
    const captured = new Map(
      this.dependencies.accounts().map((account) => {
        const owner = account.toLowerCase()
        return [owner, this.historyRevisions.get(owner) || 0] as const
      })
    )
    return (account: string) =>
      captured.has(account.toLowerCase()) &&
      captured.get(account.toLowerCase()) === (this.historyRevisions.get(account.toLowerCase()) || 0)
  }

  commitActivity(
    chainId: number,
    calls: readonly ObservedTokenApprovalCall[],
    reorgAfter: number | undefined,
    commit: (observations?: TokenApprovalObservation[]) => void,
    events: readonly ObservedApprovalEvent[] = [],
    historical = false
  ) {
    const previous = this.observations()
    let next = previous
    for (const call of calls) {
      next = this.mergeSubmitted(
        next,
        { ...call, chainId: `0x${chainId.toString(16)}` },
        call.hash,
        'external'
      )
    }
    for (const event of events) next = this.mergeEvent(next, chainId, event, historical)
    // Persist observations and scanner progress together. Failed commits remain retryable.
    commit(next === previous ? undefined : next)
    if (next !== previous) this.observationsChanged(previous)
    const backingChanges = new Set(
      events.flatMap(({ effect }) =>
        effect.type === 'approval' && effect.standard === 'erc20' && effect.spender === PERMIT2_ADDRESS
          ? [`${effect.owner}:${effect.token}`]
          : []
      )
    )
    if (reorgAfter !== undefined || backingChanges.size) {
      for (const entry of this.observations()) {
        if (
          entry.chainId === chainId &&
          (reorgAfter !== undefined ||
            (entry.kind === 'permit2' && backingChanges.has(`${entry.account}:${entry.token}`)))
        ) {
          this.invalidate(entry.id)
          this.executions.delete(entry.id)
        }
      }
    }
  }

  list(account: string): TokenApprovalView[] {
    const owner = this.requireAccount(account)
    return this.observations()
      .filter((entry) => entry.account === owner)
      .map((entry) => this.view(entry))
  }

  private view(entry: TokenApprovalObservation): TokenApprovalView {
    const { transactionHash: _hash, submittedTransactionHash: _submittedHash, ...visible } = entry
    if (!this.dependencies.chainEnabled(entry.chainId)) return { ...visible, status: 'network-off' }
    const checked = this.checks.get(entry.id)
    const age = checked ? Date.now() - checked.checkedAt : -1
    if (!checked || checked.observation !== this.version(entry) || age < 0 || age > CHECK_LIFETIME_MS) {
      return { ...visible, status: 'unchecked' }
    }
    return checked.status === 'current' && checked.amount !== undefined
      ? {
          ...visible,
          ...(checked.spender && { spender: checked.spender }),
          status: 'current',
          amount: checked.amount,
          ...(checked.permit2 && { permit2: checked.permit2 }),
          checkedAt: checked.checkedAt
        }
      : { ...visible, status: 'unavailable' }
  }

  private async read(entry: TokenApprovalObservation) {
    const observed = this.observations().find((candidate) => candidate.id === entry.id)
    if (
      !observed ||
      generation(observed) !== generation(entry) ||
      !this.dependencies.accounts().some((account) => account.toLowerCase() === entry.account) ||
      !this.dependencies.chainEnabled(entry.chainId)
    )
      return
    const version = this.version(entry)
    const key = `${entry.id}:${version}`
    const inProgress = this.pending.get(key)
    if (inProgress) return inProgress
    const operation = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined
      let authority: Awaited<ReturnType<typeof readApprovalAuthority>>
      try {
        authority = await Promise.race([
          readApprovalAuthority(entry, this.dependencies.rpc),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error('Approval check timed out')), RPC_DEADLINE_MS)
            timer.unref?.()
          })
        ])
      } catch {
        authority = undefined
      } finally {
        if (timer) clearTimeout(timer)
      }
      const current = this.observations().find((candidate) => candidate.id === entry.id)
      if (
        !current ||
        this.version(current) !== version ||
        !this.dependencies.accounts().some((account) => account.toLowerCase() === entry.account)
      )
        return
      this.checks.set(entry.id, {
        observation: version,
        status: authority ? 'current' : 'unavailable',
        ...authority,
        checkedAt: Date.now()
      })
    })()
    this.pending.set(key, operation)
    try {
      await operation
    } finally {
      if (this.pending.get(key) === operation) this.pending.delete(key)
    }
  }

  private async readSelected(selected: readonly TokenApprovalObservation[]) {
    let index = 0
    await Promise.all(
      Array.from({ length: Math.min(4, selected.length) }, async () => {
        while (index < selected.length) await this.read(selected[index++]!)
      })
    )
  }

  async refresh(account: string, ids: readonly string[]): Promise<TokenApprovalView[]> {
    const owner = this.requireAccount(account)
    if (
      !Array.isArray(ids) ||
      ids.length > MAX_TOKEN_APPROVAL_REFRESH ||
      ids.some((id) => typeof id !== 'string' || !/^[0-9a-f]{64}$/u.test(id))
    )
      throw new Error('Invalid approval selection')
    const observations = this.observations()
    const selected = [...new Set(ids)].map((id) => {
      const entry = observations.find((candidate) => candidate.id === id && candidate.account === owner)
      if (!entry) throw new Error('Approval is no longer available')
      return entry
    })
    await this.readSelected(selected)
    return this.dependencies.accounts().some((saved) => saved.toLowerCase() === owner)
      ? this.list(owner).filter((entry) => ids.includes(entry.id))
      : []
  }

  async prepareRevocation(account: string, id: string) {
    if (!this.list(account).some((entry) => entry.id === id))
      throw new Error('Approval is no longer available')
    this.invalidate(id)
    const [checked] = await this.refresh(account, [id])
    if (!checked || checked.status !== 'current') throw new Error('Allowance unavailable. Try again.')
    if (checked.amount === '0' || checked.permit2?.expired) throw new Error('No allowance to revoke')
    const approvalRevocation = approvalRevocationFor(checked)
    return Object.freeze({
      from: checked.account,
      to: approvalRevocationTarget(checked),
      chainId: `0x${checked.chainId.toString(16)}`,
      value: '0x0',
      data: revokeApprovalData(checked),
      ...(approvalRevocation && { approvalRevocation })
    })
  }

  invalidateAccountAllowances(chainId: number, account: string) {
    for (const entry of this.observations()) {
      if (entry.chainId === chainId && entry.account === account.toLowerCase()) {
        this.invalidate(entry.id)
        this.executions.delete(entry.id)
      }
    }
  }

  async afterExecution(
    chainId: number,
    hash: string,
    evidence?: string,
    receipt?: Readonly<Record<string, unknown>>
  ) {
    const logs =
      receipt?.['transactionHash'] === hash && receipt['status'] === '0x1' && Array.isArray(receipt['logs'])
        ? receipt['logs'].slice(0, 10000)
        : []
    const effects = logs.flatMap((log) => parseSimulationEffects([log]).effects)
    const permit2 = logs.flatMap((log) => parsePermit2Approval(chainId, log) ?? [])
    const previous = this.observations()
    let next = previous
    for (const effect of effects) {
      if (effect.type !== 'transfer' && effect.standard !== 'erc20') {
        next = this.mergeEvent(next, chainId, { effect, hash }, false)
      }
    }
    for (const effect of permit2) next = this.mergeEvent(next, chainId, { effect, hash }, false)
    if (next !== previous) {
      this.dependencies.save(next)
      this.observationsChanged(previous)
    }
    const entries = next.filter(
      (entry) =>
        entry.chainId === chainId &&
        (entry.transactionHash === hash ||
          entry.submittedTransactionHash === hash ||
          (entry.kind === 'permit2' &&
            permit2.some(
              (effect) =>
                effect.owner === entry.account &&
                effect.token === entry.token &&
                effect.spender === entry.spender
            )) ||
          effects.some((effect) => {
            if (effect.token !== entry.token) return false
            if (effect.type === 'transfer') {
              return (
                entry.kind === 'nft-token' &&
                effect.standard === 'erc721' &&
                effect.tokenId === entry.tokenId &&
                (effect.from === entry.account || effect.to === entry.account)
              )
            }
            if (effect.owner !== entry.account) return false
            if (effect.type === 'operator-approval') {
              return entry.kind === 'nft-operator' && effect.operator === entry.spender
            }
            return entry.kind === 'nft-token'
              ? effect.standard === 'erc721' && effect.tokenId === entry.tokenId
              : effect.standard === 'erc20' &&
                  (entry.kind === 'permit2'
                    ? effect.spender === PERMIT2_ADDRESS
                    : !entry.kind && effect.spender === entry.spender)
          }))
    )
    const selected: TokenApprovalObservation[] = []
    for (const entry of entries) {
      const execution = evidence && `${hash}:${evidence}`
      if (execution && this.executions.get(entry.id) === execution) continue
      if (execution) this.executions.set(entry.id, execution)
      this.invalidate(entry.id)
      selected.push(entry)
    }
    await this.readSelected(selected)
  }

  clear(account: string) {
    const owner = this.requireAccount(account)
    const entries = this.observations()
    this.dependencies.save(entries.filter((entry) => entry.account !== owner))
    this.historyRevisions.set(owner, ++this.sequence)
    for (const entry of entries)
      if (entry.account === owner) {
        this.checks.delete(entry.id)
        this.revisions.delete(entry.id)
        this.executions.delete(entry.id)
      }
  }
}
