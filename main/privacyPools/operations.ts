import {
  DEPOSIT_RATE_HEADROOM_PPM,
  EvmPayoutRoutingCodec,
  EvmPoolVaultChainAdapter,
  NoteStatus,
  noteTimestamp,
  YIELD_PPM_DENOMINATOR,
  type Hex,
  type Note,
  type PreparedTransaction,
  type RelayerInfo,
  type TxLog,
  type WithdrawalRelayerQuote
} from '@0xbow/privacy-pools-v2-sdk'
import { Interface, ZeroAddress, getAddress, toBeHex, type Result } from 'ethers'
import { parseAbi } from 'viem'
import { z } from 'zod'
import {
  PrivacyPoolAddressSchema,
  privacyPoolAssets,
  type PrivacyPoolAction,
  type PrivacyPoolAsset,
  type PrivacyPoolChain,
  type PrivacyPoolQuote,
  type PrivacyPoolShieldInfo,
  type PrivacyPoolShieldMaximumInput,
  type PrivacyPoolShieldStage,
  type PrivacyPoolView
} from '../../resources/domain/privacyPools'
import {
  privacyPoolAmountLimit,
  privacyPoolDecimals,
  shieldAmountError
} from '../../resources/domain/privacyPoolAmounts'
import { formatTokenBaseUnitAmount, parseTokenDecimalAmount } from '../../resources/domain/token/amount'
import { parseRpcQuantity, toRpcQuantity } from '../../resources/domain/transaction/quantity'
import { GAS_PRICE_ORACLE_ADDRESS } from '../chains/optimism'
import { aspUrl, nativeAsset, nativeRelayer, poolContracts, yieldRoutes } from './deployments'
import type { RelayReservation } from './journal'
import type { PoolSession } from './session'

const previewRedeem = 'function previewRedeem(uint256) view returns (uint256)'
const previewRedeemAbi = parseAbi([previewRedeem])
const token = new Interface([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
  'function convertToShares(uint256) view returns (uint256)',
  'function previewWithdraw(uint256) view returns (uint256)',
  previewRedeem,
  'function redeem(uint256,address,address) returns (uint256)'
])
const router = new Interface([
  'function quote(uint256) view returns (uint256 underlyingNeeded, uint256 totalShares)',
  'function quoteWithdraw(uint256) view returns (uint256)',
  'function redeemToUnderlying(uint256,address) returns (uint256)',
  'event WithdrawnToUnderlying(address indexed asset,address indexed underlying,address indexed recipient,uint256 sharesOut,uint256 underlyingToRecipient,address feeRecipient,uint256 feeShares,uint256 underlyingFee,uint256 gasFunding)'
])
const nativePayout = new Interface([
  'event Relayed(address indexed asset,address indexed recipient,uint256 recipientAmount,address indexed feeRecipient,uint256 fee,uint256 gasFunding)'
])
const entrypoint = new Interface([
  'function assets(address) view returns (bool enabled, uint256 minAmount, uint256 vettingFeeBPS, uint256 maxRelayFee)'
])
const spentNullifiers = new Interface(['function spentNullifiers(uint256) view returns (uint256)'])
const gasOracle = new Interface(['function getL1FeeUpperBound(uint256) view returns (uint256)'])
// Budget for the padded ETH deposit and wallet registration transactions.
const depositGas = 1_500_000n
const registrationGas = 300_000n
const same = (left: string, right: string) => left.toLowerCase() === right.toLowerCase()
const hex = (value: bigint) => toBeHex(value) as Hex
const uint = z
  .string()
  .regex(/^\d{1,78}$/)
  .transform(BigInt)
const estimateSchema = z.object({ feeAmount: uint, amountSent: uint, amountReceived: uint })
const poolStatsSchema = z.object({
  assets: z.array(
    z.object({
      asset: PrivacyPoolAddressSchema,
      chainId: z.string(),
      entrypoint: PrivacyPoolAddressSchema,
      allTime: z.object({ totalDepositsCount: z.number().int().nonnegative(), tvl: uint })
    })
  )
})
export const hex32 = (value: string) => toBeHex(BigInt(value), 32) as Hex
export const displayAmount = (asset: PrivacyPoolAsset, value: bigint) =>
  formatTokenBaseUnitAmount(value.toString(), privacyPoolDecimals(asset))!

export class PoolActionError extends Error {}

type Address = `0x${string}`
export type ReadRpc = (method: string, params: unknown[]) => Promise<unknown>

export interface PreparedPayment {
  view: PrivacyPoolQuote
  reservation: RelayReservation
  tokenId: Address
  relayer: RelayerInfo
  quote: WithdrawalRelayerQuote
  spend: bigint
  receive: bigint
}

export function createPoolOperations(
  chainId: PrivacyPoolChain,
  owner: Address,
  {
    session,
    rpc,
    relayer,
    hash,
    keys,
    aspClient,
    artifacts,
    client,
    httpClient,
    receiptDetails
  }: PoolSession,
  read: ReadRpc,
  submit: (tx: PreparedTransaction) => Promise<Hex>,
  observedSpendStore?: {
    readObservedSpends: () => Promise<Record<string, string>>
    writeObservedSpends: (entries: Record<string, string>) => Promise<void>
  }
) {
  const deployments = yieldRoutes[chainId]
  const vault = new EvmPoolVaultChainAdapter({
    rpcInteractor: rpc,
    contractAddress: poolContracts.poolAddress
  })
  const payout = new EvmPayoutRoutingCodec()
  let lastUnsettledFrom: bigint | undefined
  let observedSpendsLoaded = false
  let observedSpendsDirty = false
  const observedSpends = new Map<Hex, Hex>()
  const recordObservedSpend = (commitment: Hex, block: Hex) => {
    if (observedSpends.get(commitment) === block) return
    observedSpends.set(commitment, block)
    observedSpendsDirty = true
  }
  const deleteObservedSpend = (commitment: Hex) => {
    if (observedSpends.delete(commitment)) observedSpendsDirty = true
  }
  const persistObservedSpends = async () => {
    if (!observedSpendsDirty || !observedSpendsLoaded || !observedSpendStore) return
    try {
      await observedSpendStore.writeObservedSpends(Object.fromEntries(observedSpends.entries()))
      observedSpendsDirty = false
    } catch {
      // Keep observedSpendsDirty true so the next sync retries persistence.
    }
  }

  const readContract = async (
    abi: Interface,
    to: string,
    name: string,
    values: unknown[],
    block = 'latest'
  ): Promise<Result> => {
    const raw = await read('eth_call', [{ to, data: abi.encodeFunctionData(name, values) }, block])
    if (typeof raw !== 'string') throw new Error('Invalid Privacy Pools chain response')
    return abi.decodeFunctionResult(name, raw)
  }
  const readUint = async (abi: Interface, to: string, name: string, values: unknown[], block?: string) =>
    BigInt((await readContract(abi, to, name, values, block))[0])

  const redeemValue = (asset: PrivacyPoolAsset, shares: bigint) =>
    readUint(token, deployments[asset].share, 'previewRedeem', [shares])
  const sharesBalance = (asset: PrivacyPoolAsset) =>
    readUint(token, deployments[asset].share, 'balanceOf', [owner])
  const routeValue = (asset: PrivacyPoolAsset, shares: bigint) =>
    readUint(router, deployments[asset].router, 'quoteWithdraw', [shares])
  const reservationToken = (item: RelayReservation) =>
    item.tokenId ?? (item.asset === 'ETH' ? nativeAsset : deployments.USDC.share)
  const nullifierFor = (note: Note) => hex32(hash.hash([keys.privateNullifyingKey, note.commitment]))
  function amountRaw(asset: PrivacyPoolAsset, amount: string) {
    const value = parseTokenDecimalAmount(amount, privacyPoolDecimals(asset))
    if (value && value <= privacyPoolAmountLimit) return value
    throw new PoolActionError(`Enter a valid positive ${asset} amount`)
  }
  const assetFor = (note: Note): PrivacyPoolAsset | undefined => {
    if (!note.isOwned || !same(note.ownerAddress, owner)) return
    if (same(note.tokenId, deployments.ETH.share) || same(note.tokenId, nativeAsset)) return 'ETH'
    if (same(note.tokenId, deployments.USDC.share)) return 'USDC'
    return undefined
  }
  const recoverable = (note: Note) =>
    BigInt(note.value) > 0n &&
    (note.status === NoteStatus.ACTIVE ||
      note.status === NoteStatus.PENDING ||
      note.status === NoteStatus.REJECTED)

  function checkedYield(asset: PrivacyPoolAsset) {
    const api = session.yieldFor(deployments[asset].share)
    if (!api) throw new Error('Missing Privacy Pools yield route')
    return api
  }

  async function submitAndWait(tx: PreparedTransaction, onSubmitted?: () => void) {
    const txHash = await submit(tx)
    onSubmitted?.()
    const receipt = await rpc.waitForTransactionReceipt(txHash)
    if (!receipt.status || !same(receipt.txHash, txHash))
      throw new PoolActionError('The transaction did not confirm')
    return receipt
  }
  const loadRecoveryCircuit = () =>
    Promise.all([
      artifacts.getWasm('ragequit'),
      artifacts.getProvingKey('ragequit'),
      artifacts.getVerificationKey('ragequit')
    ])

  async function shieldGasReserve(setupApprovals: number) {
    const price = parseRpcQuantity(await read('eth_gasPrice', []))
    if (!price) return
    const approvals = BigInt(setupApprovals)
    const gas = depositGas + approvals * registrationGas
    if (chainId === 1) return gas * price

    // Base charges for posting the transaction data separately from execution gas.
    const dataFee = (size: bigint) =>
      readUint(gasOracle, GAS_PRICE_ORACLE_ADDRESS, 'getL1FeeUpperBound', [size])
    const [depositFee, extraFee] = await Promise.all([dataFee(2048n), setupApprovals ? dataFee(768n) : 0n])
    return gas * price + depositFee + approvals * extraFee
  }

  const shieldAmount = (asset: PrivacyPoolAsset, value: bigint) =>
    formatTokenBaseUnitAmount(value.toString(), privacyPoolDecimals(asset))!

  async function shieldRequirements(asset: PrivacyPoolAsset) {
    const { share, router: target, underlying } = deployments[asset]
    const native = asset === 'ETH'
    const [config, gasBalance, tokenBalance, registration] = await Promise.all([
      readContract(entrypoint, poolContracts.entrypointAddress, 'assets', [share]),
      read('eth_getBalance', [owner, 'pending']),
      native ? undefined : readUint(token, underlying, 'balanceOf', [owner], 'pending'),
      session.prepareRegisterKeystore()
    ])
    const ethBalance = parseRpcQuantity(gasBalance)
    if (ethBalance === undefined) throw new PoolActionError('Could not read your wallet balance.')
    const balance = tokenBalance ?? ethBalance
    const [enabled, minimumShares] = config
    let minimum = null
    if (enabled) {
      const cost = await readUint(router, target, 'quote', [minimumShares || 1n])
      // Invert the SDK's rate headroom before it converts the budget to shares.
      const spendable = YIELD_PPM_DENOMINATOR - DEPOSIT_RATE_HEADROOM_PPM
      minimum = (cost * YIELD_PPM_DENOMINATOR + spendable - 1n) / spendable
    }
    const info = {
      balance: shieldAmount(asset, balance),
      minimum: minimum === null ? null : shieldAmount(asset, minimum),
      hasGasBalance: ethBalance > 0n
    }
    return { info, balance, minimumShares, registration }
  }

  const cappedShieldAmount = (asset: PrivacyPoolAsset, value: bigint) =>
    shieldAmount(asset, value > privacyPoolAmountLimit ? privacyPoolAmountLimit : value)

  async function shieldLimits(asset: PrivacyPoolAsset): Promise<PrivacyPoolShieldInfo> {
    const { info, balance, registration } = await shieldRequirements(asset)
    const setupApprovals = Number(!!registration.keystoreCalldata) + Number(!!registration.viewingKeyCalldata)
    return {
      ...info,
      suggestedMaximum: asset === 'USDC' ? cappedShieldAmount(asset, balance) : null,
      setupApprovals
    }
  }

  async function shieldMaximum(info: PrivacyPoolShieldMaximumInput) {
    const decimals = privacyPoolDecimals('ETH')
    const balance = parseTokenDecimalAmount(info.balance, decimals)
    const minimum = parseTokenDecimalAmount(info.minimum, decimals)
    if (balance === undefined || minimum === undefined || balance < minimum) return null
    const gasReserve = await shieldGasReserve(info.setupApprovals)
    if (gasReserve === undefined || balance < minimum + gasReserve) return null
    const maximum = balance - gasReserve
    // Leave extra room for fees when Max can still cover the minimum deposit.
    return cappedShieldAmount('ETH', maximum - gasReserve >= minimum ? maximum - gasReserve : maximum)
  }

  async function shield(
    asset: PrivacyPoolAsset,
    amount: string,
    onStage?: (stage: PrivacyPoolShieldStage) => void
  ) {
    const value = amountRaw(asset, amount)
    const { info, minimumShares, registration } = await shieldRequirements(asset)
    const invalid = shieldAmountError(asset, amount, info)
    if (invalid) throw new PoolActionError(invalid)
    const deployment = deployments[asset]
    const yieldApi = checkedYield(asset)
    const { shares } = await yieldApi.deposit.sizeSharesForBudget(value)
    if (shares < (BigInt(minimumShares) || 1n)) throw new PoolActionError('Amount is below the pool minimum')
    await loadRecoveryCircuit()
    if (registration.keystoreCalldata || registration.viewingKeyCalldata) {
      onStage?.('setup')
      await session.executeRegisterKeystore(registration)
    }
    onStage?.('preparing')
    const prepared = await yieldApi.deposit.prepareYieldDeposit({ value: shares, maxUnderlyingIn: value })
    if (!same(prepared.depositTx.to, deployment.router)) throw new Error('Unexpected deposit target')
    if (BigInt(prepared.depositTx.value) !== (asset === 'ETH' ? value : 0n)) {
      throw new Error('Unexpected deposit value')
    }
    for (const tx of prepared.approvalTxs) {
      const approval = token.decodeFunctionData('approve', tx.data)
      if (
        asset !== 'USDC' ||
        !same(tx.to, deployment.underlying) ||
        !same(approval[0], deployment.router) ||
        BigInt(approval[1]) > value ||
        BigInt(tx.value) !== 0n
      )
        throw new Error('Unexpected deposit approval')
    }
    if (prepared.approvalTxs.length) onStage?.('token-approval')
    for (const tx of prepared.approvalTxs) await submitAndWait(tx)
    onStage?.('deposit')
    const receipt = await submitAndWait(prepared.depositTx, () => {
      onStage?.('confirming')
    })
    if ((await vault.getCommitmentValue(prepared.pendingNote.commitment)) === 0n)
      throw new Error('Deposit note was not found')
    return receipt.txHash
  }

  async function paymentQuote(
    route: RelayerInfo,
    tokenId: Address,
    recipient: Address,
    requested: bigint,
    cap: bigint,
    addFeeOnTop: boolean,
    useMax: boolean
  ) {
    const params = {
      asset: tokenId,
      recipient,
      extraGas: false,
      inputs: 1,
      outputs: 1
    }
    const signedQuote = async (spend: bigint) => {
      if (spend <= 0n) throw new PoolActionError('The amount must cover the relayer fee')
      const quote = await relayer.getWithdrawalQuote(route, {
        ...params,
        amount: spend.toString(),
        commit: true
      })
      const { feeCommitment: commitment } = quote
      const payoutRoute = payout.decode(commitment.data)
      const fee = uint.parse(quote.feeAmount)
      const total = spend + fee
      if (
        (cap !== 0n && fee > cap) ||
        !same(commitment.asset, tokenId) ||
        !same(commitment.recipient, recipient) ||
        !same(payoutRoute.recipient, recipient) ||
        BigInt(commitment.feeAmount) !== fee ||
        payoutRoute.feeAmount !== fee ||
        payoutRoute.nativeGas !== 0n ||
        BigInt(commitment.amountSent) !== total ||
        BigInt(quote.amountSent) !== total ||
        BigInt(commitment.amountReceived) !== spend ||
        BigInt(quote.amountReceived) !== spend ||
        commitment.extraGas ||
        commitment.expiration <= Date.now()
      )
        throw new PoolActionError('Privacy Pools returned an invalid quote')
      return { quote, fee, spend, total }
    }
    if (addFeeOnTop) return signedQuote(requested)

    // The SDK's withdrawal response requires a signature. A noncommitting estimate has none.
    const estimate = estimateSchema.parse(
      await httpClient.post(`${route.url}/v1/quote/${route.chainType}/${route.chainId}/receive`, {
        ...params,
        amount: requested.toString(),
        commit: false
      })
    )
    if (estimate.amountReceived !== requested || estimate.amountSent !== requested + estimate.feeAmount)
      throw new PoolActionError('Privacy Pools returned an invalid fee estimate')
    let fee = estimate.feeAmount
    for (let attempt = 0; attempt < (useMax ? 5 : 2); attempt++) {
      const payment = await signedQuote(requested - fee)
      if (useMax ? payment.total === requested : payment.total <= requested) return payment
      fee = payment.fee
    }
    throw new PoolActionError(
      useMax
        ? 'Couldn’t quote the full deposit. Try again or enter an amount'
        : 'The fee changed. Review a fresh quote'
    )
  }

  function paymentPools(asset: PrivacyPoolAsset, candidates: Note[]) {
    const share = deployments[asset].share
    const tokens: Address[] = asset === 'ETH' ? [share, nativeAsset] : [share]
    return tokens
      .map((tokenId) => ({
        tokenId,
        notes: candidates.filter((note) => same(note.tokenId, tokenId) && BigInt(note.value) > 0n)
      }))
      .filter(({ notes }) => notes.length > 0)
  }

  async function paymentCap(tokenId: Address) {
    const [enabled, , , cap] = await readContract(entrypoint, poolContracts.entrypointAddress, 'assets', [
      tokenId
    ])
    return enabled === true ? BigInt(cap) : undefined
  }

  async function largestPayment(asset: PrivacyPoolAsset, pools: ReturnType<typeof paymentPools>) {
    const largest = await Promise.all(
      pools.map(async (pool) => {
        const cap = await paymentCap(pool.tokenId)
        if (cap === undefined) return
        const note = pool.notes.reduce((best, item) =>
          BigInt(item.value) > BigInt(best.value) ? item : best
        )
        const value = BigInt(note.value)
        const amount = pool.tokenId === nativeAsset ? value : await redeemValue(asset, value)
        return { pool, cap, note, amount }
      })
    )
    return largest.reduce<(typeof largest)[number] | undefined>(
      (best, item) => (item && (!best || item.amount > best.amount) ? item : best),
      undefined
    )
  }

  async function paymentMaximum(asset: PrivacyPoolAsset, approved: Note[]) {
    const largest = await largestPayment(asset, paymentPools(asset, approved))
    return displayAmount(asset, largest?.amount ?? 0n)
  }

  async function preparePayment(
    intent: Pick<
      Extract<PrivacyPoolAction, { action: 'quote' }>,
      'asset' | 'purpose' | 'recipient' | 'amount' | 'addFeeOnTop' | 'useMax'
    >,
    notes: Note[],
    uuid: string,
    reserved?: RelayReservation
  ): Promise<PreparedPayment> {
    const { asset, purpose, amount, addFeeOnTop = true, useMax = false } = intent
    if (useMax && addFeeOnTop) throw new PoolActionError('Use Max includes the relayer fee')
    const recipient = getAddress(intent.recipient) as Address
    if (recipient === ZeroAddress) throw new PoolActionError('Enter an Ethereum recipient address')
    const requested = amountRaw(asset, amount)
    const deployment = deployments[asset]
    const candidates = notes.filter(
      (note) =>
        assetFor(note) === asset &&
        note.status === NoteStatus.ACTIVE &&
        (!reserved ||
          (hex32(note.commitment) === reserved.commitment && same(note.tokenId, reservationToken(reserved))))
    )
    const service = nativeRelayer(chainId)
    const pools = paymentPools(asset, candidates)
    const largest = useMax ? await largestPayment(asset, pools) : undefined
    const eligiblePools = largest ? [{ ...largest.pool, notes: [largest.note] }] : useMax ? [] : pools

    for (const { tokenId, notes: inputs } of eligiblePools) {
      const legacy = tokenId === nativeAsset
      let shares = largest ? BigInt(largest.note.value) : requested
      if (!largest && !legacy) {
        shares = await readUint(token, tokenId, addFeeOnTop ? 'previewWithdraw' : 'convertToShares', [
          requested
        ])
      }
      if (shares === 0n || !inputs.some((note) => BigInt(note.value) >= shares)) continue
      const cap = largest?.cap ?? (await paymentCap(tokenId))
      if (cap === undefined) continue
      await Promise.all([
        artifacts.getWasm('transact_1x1'),
        artifacts.getProvingKey('transact_1x1'),
        artifacts.getVerificationKey('transact_1x1')
      ])
      const route = legacy ? service : { ...service, processorAddress: deployment.router }
      const { quote, fee, spend, total } = await paymentQuote(
        route,
        tokenId,
        recipient,
        shares,
        cap,
        addFeeOnTop,
        useMax
      )
      const note = inputs.reduce<Note | undefined>(
        (best, input) =>
          BigInt(input.value) < total || (best && BigInt(best.value) <= BigInt(input.value)) ? best : input,
        undefined
      )
      if (!note) continue
      const [receive, quotedTotal] = legacy
        ? [spend, total]
        : await Promise.all([routeValue(asset, spend), routeValue(asset, total)])
      if (
        receive === 0n ||
        quotedTotal < receive ||
        (!useMax && (addFeeOnTop ? receive < requested : quotedTotal > requested))
      )
        throw new PoolActionError('The payout changed. Review a fresh quote')
      const expiresAt = quote.feeCommitment.expiration
      const createdAt = noteTimestamp(note.createdAtBlock)
      const publicLinkRisk =
        createdAt === null ||
        Date.now() - createdAt * 1000 < 24 * 60 * 60 * 1000 ||
        total === BigInt(note.value)

      return {
        view: {
          id: uuid,
          asset,
          purpose,
          recipient,
          expiresAt,
          publicLinkRisk,
          legacyNativeEth: legacy,
          receiveAmount: displayAmount(asset, receive),
          fee: displayAmount(asset, quotedTotal - receive),
          total: displayAmount(asset, quotedTotal)
        },
        relayer: route,
        quote,
        tokenId,
        spend,
        receive,
        reservation: {
          asset,
          amount,
          addFeeOnTop,
          ...(useMax ? { useMax: true as const } : {}),
          tokenId,
          purpose,
          recipient,
          expiresAt,
          receive: receive.toString(),
          fee: fee.toString(),
          commitment: hex32(note.commitment),
          nullifier: nullifierFor(note)
        }
      }
    }
    throw new PoolActionError('No approved deposit covers the payment and fee')
  }

  function paymentConfirmed(item: RelayReservation, receipt: { status: boolean; logs: TxLog[] }) {
    if (
      !receipt.status ||
      !vault.extractSpentNullifiers(receipt.logs).some((value) => hex32(value) === item.nullifier)
    ) {
      return false
    }
    const tokenId = reservationToken(item)
    const deployment = deployments[item.asset]
    return receipt.logs.some((log) => {
      if (item.asset === 'ETH' && same(tokenId, nativeAsset)) {
        if (!same(log.address, nativeRelayer(chainId).processorAddress)) return false
        const event = nativePayout.parseLog(log)
        return (
          !!event &&
          same(event.args[0], nativeAsset) &&
          same(event.args[1], item.recipient) &&
          BigInt(event.args[2]) === BigInt(item.receive) &&
          BigInt(event.args[4]) === BigInt(item.fee)
        )
      }
      if (!same(tokenId, deployment.share) || !same(log.address, deployment.router)) return false
      const event = router.parseLog(log)
      return (
        !!event &&
        same(event.args[0], deployment.share) &&
        same(event.args[1], deployment.underlying) &&
        same(event.args[2], item.recipient) &&
        BigInt(event.args[4]) >= BigInt(item.receive) &&
        (BigInt(event.args[6]) === BigInt(item.fee) || BigInt(event.args[6]) === 0n)
      )
    })
  }

  async function relay(payment: PreparedPayment) {
    const { reservation, spend, tokenId, relayer: route, quote } = payment
    const recipient = reservation.recipient as Address
    const commitment = hex32(reservation.commitment)
    const inputCommitments = [commitment]
    if (same(tokenId, nativeAsset)) {
      const receipt = await session.relayWithdraw({
        inputCommitments,
        tokenId,
        amount: hex(spend),
        recipientAddress: recipient,
        selectedQuote: { relayerInfo: route, quote }
      })
      if (!paymentConfirmed(reservation, receipt)) throw new Error('Unverified private payment receipt')
      recordObservedSpend(commitment, receipt.blockNumber)
      await persistObservedSpends()
      return { hash: receipt.txHash, receipt: await receiptDetails(receipt.txHash, receipt.blockNumber) }
    }
    const total = BigInt(quote.amountSent)
    const prepared = await checkedYield(reservation.asset).withdraw.prepareYieldWithdrawRelay({
      inputCommitments,
      amount: total,
      amountOut: total,
      recipient,
      signedFeeCommitment: quote.feeCommitment,
      slippageBps: 0n
    })
    if (prepared.quotedUnderlyingOut < payment.receive)
      throw new PoolActionError('The payout changed. Review a fresh quote')
    const txHash = await relayer.relayWithdrawal(route, {
      ...prepared.relayParams,
      minUnderlyingOut: hex(payment.receive)
    })
    const receipt = await rpc.waitForTransactionReceipt(txHash)
    if (!same(receipt.txHash, txHash) || !paymentConfirmed(reservation, receipt)) {
      throw new Error('Unverified private payment receipt')
    }
    recordObservedSpend(commitment, receipt.blockNumber)
    await persistObservedSpends()
    return { hash: txHash, receipt: await receiptDetails(txHash, receipt.blockNumber) }
  }

  async function recover(note: Note) {
    if (!assetFor(note) || !recoverable(note))
      throw new PoolActionError('This deposit is unavailable for recovery')
    await loadRecoveryCircuit()
    if (!(await session.isKeystoreRegistered())) await session.registerKeystore()
    const prepared = await session.prepareRageQuit({ commitment: note.commitment })
    if (!same(prepared.recipientAddress, owner) || !same(prepared.ragequitTx.to, poolContracts.poolAddress)) {
      throw new Error('Unexpected public recovery transaction')
    }
    const receipt = await submitAndWait(prepared.ragequitTx)
    if ((await vault.getNullifierValue(prepared.nullifierHash)) === 0n)
      throw new Error('Unverified recovery receipt')
    return receipt.txHash
  }

  async function redeem(asset: PrivacyPoolAsset, mode: 'underlying' | 'aToken') {
    const { share, zap } = deployments[asset]
    const shares = await sharesBalance(asset)
    if (!shares) throw new PoolActionError(`This wallet has no pp${asset} shares to redeem`)
    if (mode === 'aToken') {
      return (
        await submitAndWait({
          to: share,
          value: '0x0',
          data: token.encodeFunctionData('redeem', [shares, owner, owner]) as Hex
        })
      ).txHash
    }
    const allowance = await readUint(token, share, 'allowance', [owner, zap])
    if (allowance < shares) {
      await submitAndWait({
        to: share,
        value: '0x0',
        data: token.encodeFunctionData('approve', [zap, shares]) as Hex
      })
    }
    return (
      await submitAndWait({
        to: zap,
        value: '0x0',
        data: router.encodeFunctionData('redeemToUnderlying', [shares, owner]) as Hex
      })
    ).txHash
  }

  async function recoveryValues(notes: Note[]) {
    const shares = notes.filter((note) => !same(note.tokenId, nativeAsset))
    const values = shares.length
      ? await client.multicall({
          multicallAddress: '0xcA11bde05977b3631167028862bE2a173976CA11',
          allowFailure: false,
          contracts: shares.map((note) => ({
            address: note.tokenId,
            abi: previewRedeemAbi,
            functionName: 'previewRedeem',
            args: [BigInt(note.value)]
          }))
        })
      : []
    let index = 0
    return notes.map((note) => {
      const value = same(note.tokenId, nativeAsset) ? BigInt(note.value) : values[index++]
      if (value === undefined) throw new Error('Missing recovery preview')
      return { note, value }
    })
  }

  async function poolStatistics(): Promise<PrivacyPoolView['poolStats']> {
    const { assets } = poolStatsSchema.parse(
      await httpClient.get(`${aspUrl}/${chainId}/public/asset-statistics/all`)
    )
    const stats: PrivacyPoolView['poolStats'] = []
    for (const asset of privacyPoolAssets) {
      const row = assets.find(
        (item) =>
          item.chainId === String(chainId) &&
          same(item.entrypoint, poolContracts.entrypointAddress) &&
          same(item.asset, deployments[asset].share)
      )
      if (row) {
        const { totalDepositsCount, tvl } = row.allTime
        const balance = tvl ? await redeemValue(asset, tvl) : 0n
        stats.push({ asset, deposits: totalDepositsCount, balance: displayAmount(asset, balance) })
      }
    }
    return stats
  }

  const spent = async (reservation: Pick<RelayReservation, 'nullifier'>, block?: string) =>
    (await readUint(
      spentNullifiers,
      poolContracts.poolAddress,
      'spentNullifiers',
      [reservation.nullifier],
      block
    )) > 0n

  async function finalizedSpend(reservation: Pick<RelayReservation, 'nullifier'>) {
    const tagged = await spent(reservation, 'finalized').catch(() => undefined)
    if (tagged !== undefined) return tagged

    // Some RPCs serve finalized headers but require a block number for eth_call.
    const finalized = await rpc.getFinalizedBlockNumber()
    if (finalized.status !== 'finalized') return undefined
    return spent(reservation, toRpcQuantity(BigInt(finalized.blockNumber))).catch(() => undefined)
  }

  return {
    redeemValue,
    paymentMaximum,
    sharesBalance,
    assetFor,
    recoverable,
    preparePayment,
    relay,
    shield,
    shieldLimits,
    shieldMaximum,
    recover,
    redeem,
    recoveryValues,
    poolStatistics,
    spent,
    finalizedSpend,
    async sync() {
      if (!observedSpendsLoaded && observedSpendStore) {
        try {
          const saved = await observedSpendStore.readObservedSpends()
          for (const [commitment, block] of Object.entries(saved)) {
            if (!observedSpends.has(hex32(commitment))) observedSpends.set(hex32(commitment), block as Hex)
          }
          observedSpendsLoaded = true
        } catch {
          // Leave observedSpendsLoaded false so we retry hydration and never overwrite disk with partial state.
        }
      }
      // Use the boundary from before discovery so recent SDK updates are included.
      const finalized = await rpc.getFinalizedBlockNumber()
      const unsettledFrom =
        finalized.status === 'finalized'
          ? BigInt(finalized.blockNumber) + 1n
          : finalized.status === 'unsupported'
            ? BigInt(await rpc.getBlockNumber()) - 63n // The SDK uses 64 confirmations without a finalized tag.
            : undefined
      // A replacement spend can be included before the new finality boundary.
      const reorgFrom =
        lastUnsettledFrom !== undefined && unsettledFrom !== undefined && lastUnsettledFrom < unsettledFrom
          ? lastUnsettledFrom
          : unsettledFrom
      await session.discoverNotes()
      const account = await session.exportAccount()
      const notes = account.notes.filter((note) => assetFor(note) !== undefined)
      const recentSpends = notes.flatMap((note) => {
        const commitment = hex32(note.commitment)
        const observed = observedSpends.get(commitment)
        const reported = note.status === NoteStatus.SPENT ? note.spentAtBlock : null
        if (!reported && !recoverable(note)) return []
        const block = observed ?? reported
        if (!block || (!observed && reorgFrom !== undefined && BigInt(block) < reorgFrom)) return []
        return [{ note, commitment, observed, block: BigInt(block) }]
      })
      if (!recentSpends.length && !notes.some(recoverable)) {
        if (unsettledFrom !== undefined) lastUnsettledFrom = unsettledFrom
        await persistObservedSpends()
        return notes
      }
      const fromBlock = recentSpends.length ? reorgFrom : unsettledFrom
      if (fromBlock === undefined) throw new PoolActionError('Could not check recent pool activity')
      const head = await rpc.getBlockNumber()
      const headBlock = BigInt(head)
      if (fromBlock > headBlock + 1n) return notes
      const start = hex(fromBlock > 0n ? fromBlock : 0n)
      const [recoveries, payments] =
        fromBlock > headBlock
          ? [[], []]
          : await Promise.all([
              vault.fetchRagequitEvents(start, head),
              vault.fetchTransactedEvents(start, head)
            ])
      const exits = new Map(
        recoveries
          .filter((event) => same(event.ragequitter, owner))
          .map((event) => [hex32(event.commitment), event])
      )
      const exitBlockFor = (note: Note, nullifier: Hex) => {
        const exit = exits.get(hex32(note.commitment))
        return exit && hex32(exit.nullifierHash) === nullifier ? exit.blockNumber : undefined
      }
      const paymentBlocks = new Map(
        payments.flatMap(({ blockNumber, nullifierHashes }) =>
          nullifierHashes.map((nullifier) => [hex32(nullifier), blockNumber] as const)
        )
      )
      const updates = new Map<Hex, Note>()
      const settledSpends = new Set<Hex>()
      const orphaned: Note[] = []
      for (const { note, commitment, observed, block } of recentSpends) {
        const nullifier = nullifierFor(note)
        const paymentBlock = paymentBlocks.get(nullifier)
        const exitBlock = exitBlockFor(note, nullifier)
        // Discovery can lag the journal, even across multiple syncs. Check the
        // prefix before the log window only for previously verified spends.
        if (observed && !paymentBlock && !exitBlock && block <= headBlock && fromBlock > 0n) {
          if (await spent({ nullifier }, toRpcQuantity(fromBlock - 1n))) {
            if (recoverable(note)) paymentBlocks.set(nullifier, observed)
            else settledSpends.add(commitment)
            continue
          }
        }
        // Recoverable notes get a view-only overlay below until the SDK catches up.
        if (recoverable(note)) continue
        if (paymentBlock) {
          recordObservedSpend(commitment, paymentBlock)
          if (unsettledFrom !== undefined && BigInt(paymentBlock) < unsettledFrom) {
            settledSpends.add(commitment)
          }
          if (note.spentAtBlock === null || BigInt(paymentBlock) !== BigInt(note.spentAtBlock)) {
            updates.set(note.commitment, { ...note, spentAtBlock: paymentBlock })
          }
          continue
        }
        if (exitBlock) {
          updates.set(note.commitment, { ...note, status: NoteStatus.EXIT_PENDING, spentAtBlock: exitBlock })
        } else if (observed && block <= headBlock) {
          orphaned.push(note)
        }
      }
      if (orphaned.length) {
        const [leaves, commitments] = await Promise.all([
          aspClient.getAssociationSetLeaves().catch(() => []),
          Promise.all(
            orphaned.map(async (note) => ({
              note,
              timestamp: await vault.getCommitmentValue(note.commitment)
            }))
          )
        ])
        const screened = new Set(leaves.map(hex32))
        for (const { note, timestamp } of commitments) {
          if (timestamp === 0n) continue
          updates.set(note.commitment, {
            ...note,
            createdAtBlock: hex(timestamp),
            spentAtBlock: null,
            status: screened.has(hex32(hash.hash([note.label]))) ? NoteStatus.ACTIVE : NoteStatus.PENDING
          })
        }
      }
      const synced = notes.map((note) => {
        const updated = updates.get(note.commitment)
        if (updated) return updated
        if (!recoverable(note)) return note
        const nullifier = nullifierFor(note)
        const paymentBlock = paymentBlocks.get(nullifier)
        if (paymentBlock) {
          recordObservedSpend(hex32(note.commitment), paymentBlock)
          return { ...note, status: NoteStatus.SPENT, spentAtBlock: paymentBlock }
        }
        if (exitBlockFor(note, nullifier)) return { ...note, status: NoteStatus.EXIT_PENDING }
        return note
      })
      try {
        if (updates.size) {
          // Rebuild SDK lineages along with note status. Its SPENT transition is terminal.
          await session.importAccount({
            ...account,
            notes: account.notes.map((note) => updates.get(note.commitment) ?? note)
          })
        }
        // Stale discovery can replay an orphan on restart. Only retire confirmed spends.
        for (const commitment of settledSpends) deleteObservedSpend(commitment)
        if (recentSpends.every(({ block }) => block <= headBlock)) {
          lastUnsettledFrom = unsettledFrom
        }
      } finally {
        // Verified logs remain evidence even when the SDK import fails.
        await persistObservedSpends()
      }
      return synced
    },
    async confirmed(reservation: RelayReservation) {
      if (!reservation.hash) return undefined
      const receipt = await client.getTransactionReceipt({ hash: reservation.hash as Hex }).catch(() => null)
      if (!receipt || !same(receipt.transactionHash, reservation.hash)) return undefined
      const logs = receipt.logs.map((log) => ({ ...log, blockNumber: hex(log.blockNumber) }))
      return paymentConfirmed(reservation, { status: receipt.status === 'success', logs })
        ? receipt.transactionHash
        : undefined
    }
  }
}

export type PoolOperations = ReturnType<typeof createPoolOperations>
