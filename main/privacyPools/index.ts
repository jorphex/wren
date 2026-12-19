import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { SignTypedDataVersion } from '@metamask/eth-sig-util'
import { toQuantity, ZeroHash } from 'ethers'
import {
  CircuitArtifactLoadFailed,
  FeeCommitmentExpired,
  noteTimestamp,
  type Hex,
  type Note,
  type PreparedTransaction
} from '@0xbow/privacy-pools-v2-sdk'
import accounts from '../accounts'
import chains from '../chains'
import provider from '../provider'
import { bindRequestSignal } from '../provider/requestSignal'
import store from '../store'
import { requireStoreAction } from '../store/action'
import { dismissCompletedPrivacyPayment } from '../windows/dialog/privacyPayment'
import { externalAllowed, externalRequestSignal } from '../externalServices'
import { isSignerReady, isWatchOnlyAccountType } from '../../resources/domain/signer'
import { WREN_PRIVACY_POOLS_ORIGIN } from '../../resources/domain/origin'
import { privacyPoolsOriginId } from '../../resources/domain/privacyPoolContracts'
import { formatTokenBaseUnitAmount } from '../../resources/domain/token/amount'
import { privacyPoolFinalityUnavailable } from '../../resources/domain/privacyPoolMessages'
import {
  privacyPoolAssets,
  type PrivacyPoolAction,
  type PrivacyPoolAsset,
  type PrivacyPoolChain,
  type PrivacyPoolQuote,
  type PrivacyPoolResult,
  type PrivacyPoolPaymentProgress,
  type PrivacyPoolShieldMaximumInput,
  type PrivacyPoolShieldStage,
  type PrivacyPoolView
} from '../../resources/domain/privacyPools'
import { nativeAsset } from './deployments'
import { poolKeyPayload } from './key'
import { createRelayJournal, type RelayReservation } from './journal'
import { createPoolSession } from './session'
import {
  createPoolOperations,
  displayAmount,
  hex32,
  PoolActionError,
  type PoolOperations,
  type PreparedPayment
} from './operations'

const origin = privacyPoolsOriginId
const assertUnshieldRecipient = (purpose: 'send' | 'unshield', recipient: string) => {
  if (
    purpose === 'unshield' &&
    isWatchOnlyAccountType(accounts.get(recipient.toLowerCase())?.lastSignerType)
  ) {
    throw new PoolActionError('Choose one of your saved wallet addresses for Unshield')
  }
}
const empty = {
  synced: false,
  balances: [],
  recoverable: [],
  sharesToRedeem: { ETH: '0', USDC: '0' },
  poolStats: [],
  relay: 'idle'
} satisfies Omit<PrivacyPoolView, 'supported' | 'unlocked'>

type Scope = Pick<PrivacyPoolAction, 'account' | 'chainId'>
type Context = ReturnType<typeof selection>
type WalletContext = Omit<Context, 'chainId'>
type Journal = ReturnType<typeof createRelayJournal>
type Session = Context & {
  controller: AbortController
  operation?: PoolOperations
  journal?: Journal
  reservation: RelayReservation | null
  posting: RelayReservation | null
  onRelayHash?: (hash: Hex) => void
  quote: PreparedPayment | null
  notes: Note[]
  recoveryIds: Map<string, Note>
  data: Omit<PrivacyPoolView, 'supported' | 'unlocked'>
}

let current: Session | undefined
let unlockedWallet: (WalletContext & { signature: Hex }) | undefined
let busy = false
let id = 0

function selection({ account, chainId }: Scope) {
  const selected = accounts.current()
  const signer = selected?.getSigner()
  return { account: account.toLowerCase() as Hex, chainId, selected, signer }
}

function supported(context: WalletContext) {
  return (
    context.selected?.id.toLowerCase() === context.account &&
    (context.signer?.type === 'seed' || context.signer?.type === 'ring')
  )
}

const connected = (id: PrivacyPoolChain) => {
  const network = store('main.networks.ethereum', id)
  return Boolean(network?.on && chains.connections.ethereum[id]?.active?.connected)
}

function usable(context: WalletContext) {
  return (
    supported(context) &&
    context.selected === accounts.current() &&
    context.signer === context.selected?.getSigner() &&
    !!context.signer &&
    isSignerReady(context.signer)
  )
}

function closeSession() {
  if (!current) return
  current.controller.abort()
  current.journal?.close()
  current = undefined
}

function lock() {
  unlockedWallet = undefined
  closeSession()
}

function discardStaleUnlock() {
  const wallet = current ?? unlockedWallet
  if (wallet && !usable(wallet)) lock()
}

store.observer(() => {
  store('selected.current')
  store('main.signers')
  discardStaleUnlock()
})

function active(scope: Scope) {
  discardStaleUnlock()
  if (current?.chainId === scope.chainId && current.account === scope.account.toLowerCase()) return current
  return undefined
}

const signatureFor = (scope: Scope) =>
  unlockedWallet?.account === scope.account.toLowerCase() ? unlockedWallet.signature : undefined

export function privacyPoolsView(scope: Scope): PrivacyPoolView {
  const session = active(scope)
  return {
    supported: supported(selection(scope)),
    unlocked: !!signatureFor(scope),
    ...(session?.data ?? empty)
  }
}

async function readShield<T>(scope: Scope, read: (operation: PoolOperations) => Promise<T>) {
  const session = active(scope)
  if (!session?.operation || !session.data.synced || !connected(scope.chainId)) return null
  try {
    const result = await read(session.operation)
    assertCurrent(session)
    return result
  } catch {
    return null
  }
}

export function privacyPoolsShieldInfo(scope: Scope & { asset: PrivacyPoolAsset }) {
  return readShield(scope, (operation) => operation.shieldLimits(scope.asset))
}

export function privacyPoolsShieldMaximum(scope: Scope, info: PrivacyPoolShieldMaximumInput) {
  return readShield(scope, (operation) => operation.shieldMaximum(info))
}

function assertCurrent(session: Session) {
  if (current !== session || !usable(session) || session.controller.signal.aborted) {
    throw new PoolActionError('Select and unlock the wallet that controls this shielded balance')
  }
  if (!connected(session.chainId)) throw new PoolActionError('Connect the selected network in Settings')
}

const requireServices = () => {
  if (!externalAllowed('privacyPools'))
    throw new PoolActionError('Privacy Pools services are paused in Settings')
}

function requireRelayJournal(session: Session) {
  if (!session.journal) throw new PoolActionError('Wren could not read the previous payment record')
  return session.journal
}

function sendRpc(session: Session, method: string, params: unknown[]) {
  assertCurrent(session)
  return new Promise<unknown>((resolve, reject) => {
    const signal = session.controller.signal
    const stop = () => complete(new Error('Privacy Pools RPC interrupted'))
    const timer = setTimeout(stop, 18_000)
    function complete(error?: Error, value?: unknown) {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      if (error) reject(error)
      else resolve(value)
    }
    signal.addEventListener('abort', stop, { once: true })
    try {
      chains.send(
        { id: ++id, jsonrpc: '2.0', method, params },
        (value: RPCResponsePayload) => {
          if (value.error) complete(new Error(value.error.message || 'Configured RPC request failed'))
          else complete(undefined, value.result)
        },
        { type: 'ethereum', id: session.chainId }
      )
    } catch (error) {
      complete(error instanceof Error ? error : new Error('Configured RPC request failed'))
    }
  })
}

function review(session: Session, request: (response: RPCRequestCallback) => void) {
  assertCurrent(session)
  dismissCompletedPrivacyPayment()
  return new Promise<Hex>((resolve, reject) => {
    const signal = session.controller.signal
    const stop = () => reject(new PoolActionError('The wallet review was interrupted'))
    signal.addEventListener('abort', stop, { once: true })
    const response = bindRequestSignal((value: RPCResponsePayload) => {
      signal.removeEventListener('abort', stop)
      if (typeof value.result === 'string' && /^0x[\da-f]+$/i.test(value.result) && !value.error) {
        resolve(value.result as Hex)
      } else {
        reject(
          new PoolActionError(
            value.error?.code === 4001
              ? 'You declined the wallet review'
              : 'The wallet review did not complete'
          )
        )
      }
    }, signal)
    try {
      request(response)
    } catch (error) {
      signal.removeEventListener('abort', stop)
      reject(error)
    }
  })
}

function queueTransaction(session: Session, tx: PreparedTransaction) {
  const chainId = toQuantity(session.chainId)
  return review(session, (response) =>
    provider.sendTransaction(
      {
        id: ++id,
        jsonrpc: '2.0',
        method: 'eth_sendTransaction',
        chainId,
        _origin: origin,
        params: [
          { from: session.account, to: tx.to, data: tx.data, value: toQuantity(BigInt(tx.value)), chainId }
        ]
      },
      response,
      { type: 'ethereum', id: session.chainId }
    )
  )
}

function ensureReviewOrigin(chainId: PrivacyPoolChain) {
  const existing = store('main.origins', origin)
  if (!existing) {
    requireStoreAction('initOrigin')(origin, {
      name: WREN_PRIVACY_POOLS_ORIGIN,
      provenance: 'managed',
      sessionOnly: false,
      chain: { type: 'ethereum', id: chainId }
    })
  } else {
    if (
      existing.name !== WREN_PRIVACY_POOLS_ORIGIN ||
      existing.provenance !== 'managed' ||
      existing.sourceId
    ) {
      throw new PoolActionError('Wren could not authorize the Privacy Pools review')
    }
    if (existing.chain.type !== 'ethereum' || existing.chain.id !== chainId) {
      requireStoreAction('switchOriginChain')(origin, chainId, 'ethereum')
    }
  }
}

async function open(scope: Scope, approvedSignature?: Hex) {
  const context = selection(scope)
  if (!usable(context)) throw new PoolActionError('Unlock a Wren software signer to use Privacy Pools')
  if (!connected(scope.chainId)) throw new PoolActionError('Connect the selected network in Settings')
  ensureReviewOrigin(scope.chainId)
  closeSession()
  const session: Session = {
    ...context,
    controller: new AbortController(),
    data: empty,
    notes: [],
    recoveryIds: new Map(),
    reservation: null,
    posting: null,
    quote: null
  }
  current = session
  const data = poolKeyPayload(session.account)
  try {
    const signature =
      approvedSignature ??
      (await review(session, (response) =>
        provider.signTypedData(
          {
            id: ++id,
            jsonrpc: '2.0',
            method: 'eth_signTypedData_v4',
            _origin: origin,
            params: [session.account, JSON.stringify(data)]
          },
          SignTypedDataVersion.V4,
          { type: 'ethereum', id: session.chainId },
          response,
          true
        )
      ))
    assertCurrent(session)
    const { account, selected, signer } = context
    unlockedWallet = { account, selected, signer, signature }
    const rpc = (method: string, params: unknown[]) => sendRpc(session, method, params)
    const profileDirectory = app.getPath('userData')
    const sdk = await createPoolSession({
      owner: session.account,
      chainId: session.chainId,
      profileDirectory,
      derivation: { signature, signerAddress: session.account, addressHash: data.message.addressHash as Hex },
      signal: session.controller.signal,
      servicesSignal: () => externalRequestSignal('privacyPools'),
      rpc,
      sendTransaction: (tx) => queueTransaction(session, tx),
      async beforeRelay() {
        requireServices()
        assertCurrent(session)
        const entry = session.posting
        if (!session.journal || !entry || entry.expiresAt <= Date.now())
          throw new PoolActionError('Review a fresh quote')
        session.posting = null
        const prior = session.reservation
        await session.journal.write(entry)
        try {
          assertCurrent(session)
          requireServices()
          if (entry.expiresAt <= Date.now()) throw new PoolActionError('Review a fresh quote')
        } catch (error) {
          await (prior ? session.journal.write(prior) : session.journal.clear()).catch(() => {})
          throw error
        }
        session.reservation = entry
      },
      async recordHash(hash) {
        assertCurrent(session)
        if (!session.reservation || !session.journal) throw new Error('Missing relay journal')
        const entry = { ...session.reservation, hash }
        await session.journal.write(entry)
        session.reservation = entry
        session.onRelayHash?.(hash)
      }
    })
    assertCurrent(session)
    const journal = createRelayJournal(
      profileDirectory,
      session.chainId,
      session.account,
      sdk.keys.viewingPrivateKey
    )
    session.journal = journal
    try {
      session.reservation = await journal.read()
    } catch {
      journal.close()
      delete session.journal
      session.data = { ...session.data, relay: 'unreadable' }
    }
    assertCurrent(session)
    session.operation = createPoolOperations(
      session.chainId,
      session.account,
      sdk,
      rpc,
      (tx) => queueTransaction(session, tx),
      session.journal
    )
  } catch (error) {
    if (current === session) closeSession()
    throw error
  }
  return session
}

async function reconcile(session: Session, operation: PoolOperations) {
  const journal = session.journal
  if (!journal) return { relay: 'unreadable' } as const
  const reservation = session.reservation
  if (!reservation) return { relay: session.data.relay === 'settled' ? 'settled' : 'idle' } as const
  if (!(await operation.spent(reservation))) {
    return { relay: reservation.expiresAt <= Date.now() ? 'retry' : 'checking' } as const
  }
  const finalized = await operation.finalizedSpend(reservation)
  if (finalized) {
    const hash = await operation.confirmed(reservation)
    await journal.clear()
    session.reservation = null
    return { relay: hash ? 'idle' : 'settled', hash } as const
  }
  return { relay: finalized === undefined ? 'finality-unavailable' : 'finalizing' } as const
}

async function refresh(session: Session, operation: PoolOperations) {
  assertCurrent(session)
  session.data = { ...session.data, synced: false }
  const stats = externalAllowed('privacyPools')
    ? Promise.race([operation.poolStatistics().catch(() => []), delay(2500, [], { ref: false })])
    : []
  const notes = await operation.sync()
  const assets = privacyPoolAssets.map((asset) => {
    const held = notes.filter((note) => operation.assetFor(note) === asset)
    return { asset, held, approved: held.filter((note) => note.status === 'ACTIVE') }
  })
  const limitDeadline = delay(2500, null, { ref: false })
  const paymentLimits = Promise.all(
    assets.map(({ asset, approved }) =>
      Promise.race([operation.paymentMaximum(asset, approved).catch(() => null), limitDeadline])
    )
  )
  const quantity = async (asset: PrivacyPoolAsset, items: Note[]) => {
    let native = 0n
    let shares = 0n
    for (const note of items) {
      if (note.tokenId.toLowerCase() === nativeAsset) native += BigInt(note.value)
      else shares += BigInt(note.value)
    }
    const underlying = shares ? await operation.redeemValue(asset, shares) : 0n
    return displayAmount(asset, native + underlying)
  }
  const balances = await Promise.all(
    assets.map(async ({ asset, held, approved }) => {
      const [screened, pending, rejected] = await Promise.all([
        quantity(asset, approved),
        quantity(
          asset,
          held.filter((note) => note.status === 'PENDING')
        ),
        quantity(
          asset,
          held.filter((note) => note.status === 'REJECTED')
        )
      ])
      return { asset, screened, pending, rejected }
    })
  )
  const recoveryNotes = notes.filter(operation.recoverable)
  const [recoveryValues, ethShares, usdcShares] = await Promise.all([
    operation.recoveryValues(recoveryNotes),
    operation.sharesBalance('ETH'),
    operation.sharesBalance('USDC')
  ])
  const recoveryIds = new Map<string, Note>()
  const recoverable: PrivacyPoolView['recoverable'] = []
  for (const { note, value } of recoveryValues) {
    const asset = operation.assetFor(note)
    if (!asset) continue
    const id = randomUUID()
    recoveryIds.set(id, note)
    recoverable.push({
      id,
      asset,
      amount: displayAmount(asset, value),
      returnsShares: note.tokenId.toLowerCase() !== nativeAsset,
      createdAt: noteTimestamp(note.createdAtBlock),
      reference: hex32(note.commitment).slice(-8)
    })
  }
  const sharesToRedeem = {
    ETH: formatTokenBaseUnitAmount(ethShares.toString(), 18)!,
    USDC: formatTokenBaseUnitAmount(usdcShares.toString(), 18)!
  }
  const { relay, hash } = await reconcile(session, operation)
  const [poolStats, limits] = await Promise.all([stats, paymentLimits])
  assertCurrent(session)
  session.notes = notes
  session.recoveryIds = recoveryIds
  session.data = {
    balances: balances.map((balance, index) => ({
      ...balance,
      availableInOnePayment: limits[index] ?? null
    })),
    recoverable,
    sharesToRedeem,
    poolStats,
    relay,
    synced: true
  }
  return { relay, hash }
}

export async function privacyPoolsAction(
  request: PrivacyPoolAction,
  approvePayment: (quote: PrivacyPoolQuote, signal: AbortSignal) => Promise<boolean>,
  onShieldStage?: (stage: PrivacyPoolShieldStage) => void,
  onPaymentProgress?: (progress: PrivacyPoolPaymentProgress) => void
): Promise<PrivacyPoolResult> {
  const success = (extra: Omit<Extract<PrivacyPoolResult, { success: true }>, 'success' | 'view'> = {}) =>
    ({ success: true, view: privacyPoolsView(request), ...extra }) as const
  if (request.action === 'lock') {
    if (active(request) || signatureFor(request)) lock()
    return success()
  }
  if (busy) return { success: false, error: 'A Privacy Pools operation is still in progress' }
  busy = true
  let session: Session | undefined
  let previousReservation: RelayReservation | null = null
  try {
    session = active(request)
    const signature = signatureFor(request)
    if (!session && (request.action === 'open' || (request.action === 'refresh' && signature))) {
      session = await open(request, signature)
    }
    const operation = session?.operation
    if (!session || !operation) throw new PoolActionError('Unlock the shielded balance first')
    assertCurrent(session)
    if (request.action === 'open' || request.action === 'refresh') {
      const { hash } = await refresh(session, operation)
      return success(hash ? { hash } : {})
    }
    if (!session.data.synced) throw new PoolActionError('Refresh the shielded balance before continuing')
    if (request.action === 'quote' || request.action === 'retry') {
      requireRelayJournal(session)
      requireServices()
      session.quote = null
      const reserved = session.reservation
      if (
        (request.action === 'retry' && (!reserved || session.data.relay !== 'retry')) ||
        (request.action === 'quote' && reserved)
      )
        throw new PoolActionError('Check the previous payment before continuing')
      const intent = reserved ?? (request.action === 'quote' ? request : undefined)
      if (!intent) throw new PoolActionError('There is no payment to retry')
      assertUnshieldRecipient(intent.purpose, intent.recipient)
      const quote = await operation.preparePayment(intent, session.notes, randomUUID(), reserved ?? undefined)
      assertCurrent(session)
      session.quote = quote
      return success({ quote: quote.view })
    }
    if (request.action === 'confirm') {
      requireRelayJournal(session)
      previousReservation = session.reservation
      requireServices()
      const payment = session.quote
      session.quote = null
      if (!payment || request.quoteId !== payment.view.id || Date.now() >= payment.view.expiresAt) {
        throw new PoolActionError('The quote expired. Review a fresh quote')
      }
      assertUnshieldRecipient(payment.view.purpose, payment.view.recipient)
      if (
        session.reservation &&
        (session.reservation.commitment !== payment.reservation.commitment ||
          session.reservation.amount !== payment.reservation.amount ||
          (session.reservation.addFeeOnTop ?? true) !== (payment.reservation.addFeeOnTop ?? true) ||
          session.reservation.useMax !== payment.reservation.useMax ||
          (session.reservation.tokenId !== undefined &&
            session.reservation.tokenId.toLowerCase() !== payment.reservation.tokenId?.toLowerCase()) ||
          session.reservation.recipient.toLowerCase() !== payment.reservation.recipient.toLowerCase())
      ) {
        throw new PoolActionError('The previous payment remains unresolved')
      }
      const approved = await approvePayment(payment.view, session.controller.signal)
      assertCurrent(session)
      if (!approved) return { success: false, error: 'Payment canceled.', canceled: true }
      // Check the RPC without sending the deposit's nullifier before submission.
      const finalityProbe = await operation.finalizedSpend({ nullifier: ZeroHash })
      assertCurrent(session)
      requireServices()
      if (payment.view.expiresAt <= Date.now())
        throw new PoolActionError('The quote expired. Review a fresh quote')
      if (finalityProbe === undefined) throw new PoolActionError(privacyPoolFinalityUnavailable)
      session.onRelayHash = (hash) => onPaymentProgress?.({ phase: 'confirming', hash })
      session.posting = payment.reservation
      const { hash, receipt } = await operation.relay(payment)
      session.data = { ...session.data, relay: 'finalizing' }
      const evidence = { hash, ...(receipt ? { receipt } : {}) }
      onPaymentProgress?.({ phase: 'updating-balance', ...evidence })
      const refreshed = await refresh(session, operation).catch(() => undefined)
      if (refreshed?.relay === 'checking' || refreshed?.relay === 'retry') {
        return { success: false, error: 'The payout is no longer confirmed. Check payment status.' }
      }
      onPaymentProgress?.({ phase: 'confirmed', ...evidence })
      return success({ hash })
    }
    session.quote = null
    let hash: Hex | undefined
    if (request.action === 'shield') {
      requireRelayJournal(session)
      if (session.reservation) throw new PoolActionError('Check the previous payment before continuing')
      requireServices()
      hash = await operation.shield(request.asset, request.amount, onShieldStage)
    } else if (request.action === 'recover') {
      const note = session.recoveryIds.get(request.noteId)
      if (!note) throw new PoolActionError('Refresh the shielded balance to find this deposit')
      const reserved = session.reservation?.commitment === hex32(note.commitment) ? session.reservation : null
      if (reserved && (session.data.relay !== 'retry' || (await operation.spent(reserved)))) {
        throw new PoolActionError('This deposit is reserved. Refresh to check the previous payment')
      }
      hash = await operation.recover(note)
      if (reserved) {
        await session.journal?.clear().catch(() => {})
        session.reservation = null
      }
    } else if (request.action === 'redeem') {
      hash = await operation.redeem(request.asset, request.mode)
    }
    await refresh(session, operation).catch(() => {})
    return success(hash ? { hash } : {})
  } catch (error) {
    if (session?.reservation && request.action === 'confirm' && session.reservation !== previousReservation) {
      session.data = { ...session.data, relay: 'checking' }
      return {
        success: false,
        error: 'The previous payment may have been submitted. Refresh to check its on-chain status'
      }
    }
    if (error instanceof FeeCommitmentExpired) {
      return { success: false, error: 'The quote expired. Review a fresh quote' }
    }
    if (
      request.action === 'recover' &&
      error instanceof CircuitArtifactLoadFailed &&
      !externalAllowed('privacyPools')
    ) {
      return {
        success: false,
        error: 'Recovery proof files are unavailable. Enable Privacy Pools services to download them'
      }
    }
    return {
      success: false,
      error:
        error instanceof PoolActionError
          ? error.message
          : 'Privacy Pools could not finish this action. Refresh and check your wallet'
    }
  } finally {
    if (session) {
      session.posting = null
      delete session.onRelayHash
    }
    busy = false
  }
}
