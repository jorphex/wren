import {
  EvmPayoutRoutingCodec,
  EvmPoolVaultChainAdapter,
  NoteStatus,
  type Hex,
  type Note,
  type PreparedTransaction,
  type RelayerInfo,
  type TxLog,
  type WithdrawalRelayerQuote
} from '@0xbow/privacy-pools-v2-sdk'
import { Interface, ZeroAddress, formatUnits, getAddress, toBeHex, type Result } from 'ethers'
import type {
  PrivacyPoolAction,
  PrivacyPoolAsset,
  PrivacyPoolChain,
  PrivacyPoolQuote
} from '../../resources/domain/privacyPools'
import { parseTokenDecimalAmount } from '../../resources/domain/token/amount'
import { nativeAsset, nativeRelayer, poolContracts, usdcDeployments } from './deployments'
import type { RelayReservation } from './journal'
import type { PoolSession } from './session'

const token = new Interface([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
  'function previewWithdraw(uint256) view returns (uint256)',
  'function previewRedeem(uint256) view returns (uint256)',
  'function redeem(uint256,address,address) returns (uint256)'
])
const router = new Interface([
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
const same = (left: string, right: string) => left.toLowerCase() === right.toLowerCase()
const hex = (value: bigint) => toBeHex(value) as Hex
export const hex32 = (value: string) => toBeHex(BigInt(value), 32) as Hex
export const units = (asset: PrivacyPoolAsset) => (asset === 'ETH' ? 18 : 6)
export const displayAmount = (asset: PrivacyPoolAsset, value: bigint) => formatUnits(value, units(asset))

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
  { session, rpc, relayer, hash, keys, artifacts, client }: PoolSession,
  read: ReadRpc,
  submit: (tx: PreparedTransaction) => Promise<Hex>
) {
  const usdc = usdcDeployments[chainId]
  const vault = new EvmPoolVaultChainAdapter({
    rpcInteractor: rpc,
    contractAddress: poolContracts.poolAddress
  })
  const payout = new EvmPayoutRoutingCodec()

  const readContract = async (
    abi: Interface,
    to: string,
    name: string,
    values: unknown[]
  ): Promise<Result> => {
    const raw = await read('eth_call', [{ to, data: abi.encodeFunctionData(name, values) }, 'latest'])
    if (typeof raw !== 'string') throw new Error('Invalid Privacy Pools chain response')
    return abi.decodeFunctionResult(name, raw)
  }
  const readUint = async (abi: Interface, to: string, name: string, values: unknown[]) =>
    BigInt((await readContract(abi, to, name, values))[0])

  const assetId = (asset: PrivacyPoolAsset) => (asset === 'ETH' ? nativeAsset : usdc.ppUSDC)
  const redeemValue = (shares: bigint) => readUint(token, usdc.ppUSDC, 'previewRedeem', [shares])
  const sharesBalance = () => readUint(token, usdc.ppUSDC, 'balanceOf', [owner])
  const routeValue = (shares: bigint) => readUint(router, usdc.ppRouter, 'quoteWithdraw', [shares])
  const nullifierFor = (note: Note) => hex32(hash.hash([keys.privateNullifyingKey, note.commitment]))
  function amountRaw(asset: PrivacyPoolAsset, amount: string) {
    const value = parseTokenDecimalAmount(amount, units(asset))
    if (value && value < 2n ** 128n) return value
    throw new PoolActionError(`Enter a valid positive ${asset} amount`)
  }
  const assetFor = (note: Note): PrivacyPoolAsset | undefined => {
    if (!note.isOwned || !same(note.ownerAddress, owner)) return
    if (same(note.tokenId, nativeAsset)) return 'ETH'
    if (same(note.tokenId, usdc.ppUSDC)) return 'USDC'
    return undefined
  }
  const recoverable = (note: Note) =>
    BigInt(note.value) > 0n &&
    (note.status === NoteStatus.ACTIVE ||
      note.status === NoteStatus.PENDING ||
      note.status === NoteStatus.REJECTED)

  function checkedYield() {
    const api = session.yieldFor(usdc.ppUSDC)
    if (!api) throw new Error('Missing Privacy Pools USDC route')
    return api
  }

  async function submitAndWait(tx: PreparedTransaction) {
    const txHash = await submit(tx)
    const receipt = await rpc.waitForTransactionReceipt(txHash)
    if (!receipt.status || !same(receipt.txHash, txHash))
      throw new PoolActionError('The transaction did not confirm')
    return receipt
  }
  async function register() {
    if (!(await session.isKeystoreRegistered())) await session.registerKeystore()
  }
  const loadRecoveryCircuit = () =>
    Promise.all([
      artifacts.getWasm('ragequit'),
      artifacts.getProvingKey('ragequit'),
      artifacts.getVerificationKey('ragequit')
    ])

  async function shield(asset: PrivacyPoolAsset, amount: string) {
    const value = amountRaw(asset, amount)
    const id = assetId(asset)
    const [enabled, min] = await readContract(entrypoint, poolContracts.entrypointAddress, 'assets', [id])
    if (enabled !== true) throw new PoolActionError(`${asset} deposits are unavailable on this network`)
    const yieldApi = asset === 'USDC' ? checkedYield() : undefined
    const budget = await yieldApi?.deposit.sizeSharesForBudget(value)
    if ((budget?.shares ?? value) < BigInt(min)) throw new PoolActionError('Amount is below the pool minimum')
    await loadRecoveryCircuit()
    await register()
    const prepared =
      yieldApi && budget
        ? await yieldApi.deposit.prepareYieldDeposit({ value: budget.shares, maxUnderlyingIn: value })
        : await session.prepareDeposit({ tokenId: id, value: hex(value) })
    const depositTarget = yieldApi ? usdc.ppRouter : poolContracts.entrypointAddress
    if (!same(prepared.depositTx.to, depositTarget)) throw new Error('Unexpected deposit target')
    if (yieldApi ? BigInt(prepared.depositTx.value) !== 0n : BigInt(prepared.depositTx.value) < value) {
      throw new Error('Unexpected deposit value')
    }
    for (const tx of prepared.approvalTxs) {
      const approval = token.decodeFunctionData('approve', tx.data)
      if (
        !yieldApi ||
        !same(tx.to, usdc.underlying) ||
        !same(approval[0], usdc.ppRouter) ||
        BigInt(approval[1]) > value ||
        BigInt(tx.value) !== 0n
      )
        throw new Error('Unexpected deposit approval')
    }
    for (const tx of prepared.approvalTxs) await submitAndWait(tx)
    const receipt = await submitAndWait(prepared.depositTx)
    if ((await vault.getCommitmentValue(prepared.pendingNote.commitment)) === 0n)
      throw new Error('Deposit note was not found')
    return receipt.txHash
  }

  async function preparePayment(
    intent: Pick<
      Extract<PrivacyPoolAction, { action: 'quote' }>,
      'asset' | 'purpose' | 'recipient' | 'amount'
    >,
    notes: Note[],
    uuid: string,
    reserved?: RelayReservation
  ): Promise<PreparedPayment> {
    const { asset, purpose, amount } = intent
    const recipient = getAddress(intent.recipient) as Address
    if (recipient === ZeroAddress) throw new PoolActionError('Enter an Ethereum recipient address')
    const requested = amountRaw(asset, amount)
    const tokenId = assetId(asset)
    const spend =
      asset === 'ETH' ? requested : await readUint(token, usdc.ppUSDC, 'previewWithdraw', [requested])
    const service = nativeRelayer(chainId)
    const route = asset === 'ETH' ? service : { ...service, processorAddress: usdc.ppRouter }
    const inputs = notes.filter(
      (note) =>
        assetFor(note) === asset &&
        note.status === NoteStatus.ACTIVE &&
        (!reserved || hex32(note.commitment) === reserved.commitment) &&
        BigInt(note.value) >= spend
    )
    if (!inputs.length) throw new PoolActionError('No approved deposit covers this payment')
    await Promise.all([
      artifacts.getWasm('transact_1x1'),
      artifacts.getProvingKey('transact_1x1'),
      artifacts.getVerificationKey('transact_1x1')
    ])
    const quote = await relayer.getWithdrawalQuote(route, {
      asset: tokenId,
      recipient,
      amount: spend.toString(),
      commit: true,
      extraGas: false,
      inputs: 1,
      outputs: 1
    })
    const { feeCommitment: commitment } = quote
    const payoutRoute = payout.decode(commitment.data)
    const fee = BigInt(quote.feeAmount)
    const total = spend + fee
    const [enabled, , , cap] = await readContract(entrypoint, poolContracts.entrypointAddress, 'assets', [
      tokenId
    ])
    const expiresAt = commitment.expiration
    if (
      enabled !== true ||
      fee < 0n ||
      (BigInt(cap) !== 0n && fee > BigInt(cap)) ||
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
      expiresAt <= Date.now()
    )
      throw new PoolActionError('Privacy Pools returned an invalid quote')
    const note = inputs.reduce<Note | undefined>(
      (best, input) =>
        BigInt(input.value) < total || (best && BigInt(best.value) <= BigInt(input.value)) ? best : input,
      undefined
    )
    if (!note) throw new PoolActionError('No approved deposit covers the payment and fee')
    const receive = asset === 'ETH' ? spend : await routeValue(spend)
    if (receive < requested)
      throw new PoolActionError('The USDC redemption rate changed. Request a fresh quote')
    const quotedTotal = asset === 'ETH' ? total : await routeValue(total)
    if (quotedTotal < receive) throw new Error('Unexpected USDC debit')
    const firstSeen = Number(BigInt(note.createdAtBlock)) * 1000
    const publicLinkRisk = Date.now() - firstSeen < 24 * 60 * 60 * 1000 || total === BigInt(note.value)
    const view = {
      id: uuid,
      asset,
      purpose,
      recipient,
      expiresAt,
      publicLinkRisk,
      receiveAmount: displayAmount(asset, receive),
      fee: displayAmount(asset, quotedTotal - receive),
      total: displayAmount(asset, quotedTotal)
    }
    return {
      view,
      relayer: route,
      quote,
      tokenId,
      spend,
      receive,
      reservation: {
        asset,
        amount,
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

  function paymentConfirmed(item: RelayReservation, receipt: { status: boolean; logs: TxLog[] }) {
    if (
      !receipt.status ||
      !vault.extractSpentNullifiers(receipt.logs).some((value) => hex32(value) === item.nullifier)
    ) {
      return false
    }
    return receipt.logs.some((log) => {
      if (item.asset === 'ETH') {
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
      if (!same(log.address, usdc.ppRouter)) return false
      const event = router.parseLog(log)
      return (
        !!event &&
        same(event.args[0], usdc.ppUSDC) &&
        same(event.args[1], usdc.underlying) &&
        same(event.args[2], item.recipient) &&
        BigInt(event.args[4]) >= BigInt(item.receive) &&
        (BigInt(event.args[6]) === BigInt(item.fee) || BigInt(event.args[6]) === 0n)
      )
    })
  }

  async function relay(payment: PreparedPayment) {
    const { reservation, spend, tokenId, relayer: route, quote } = payment
    const recipient = reservation.recipient as Address
    const inputCommitments = [reservation.commitment as Hex]
    if (reservation.asset === 'ETH') {
      const receipt = await session.relayWithdraw({
        inputCommitments,
        tokenId,
        amount: hex(spend),
        recipientAddress: recipient,
        selectedQuote: { relayerInfo: route, quote }
      })
      if (!paymentConfirmed(reservation, receipt)) throw new Error('Unverified private payment receipt')
      return receipt.txHash
    }
    const total = BigInt(quote.amountSent)
    const prepared = await checkedYield().withdraw.prepareYieldWithdrawRelay({
      inputCommitments,
      amount: total,
      amountOut: total,
      recipient,
      signedFeeCommitment: quote.feeCommitment,
      slippageBps: 0n
    })
    if (prepared.quotedUnderlyingOut < payment.receive)
      throw new PoolActionError('The USDC quote changed. Review a fresh quote')
    const txHash = await relayer.relayWithdrawal(route, {
      ...prepared.relayParams,
      minUnderlyingOut: hex(payment.receive)
    })
    const receipt = await rpc.waitForTransactionReceipt(txHash)
    if (!same(receipt.txHash, txHash) || !paymentConfirmed(reservation, receipt)) {
      throw new Error('Unverified private payment receipt')
    }
    return txHash
  }

  async function recover(note: Note) {
    if (!assetFor(note) || !recoverable(note))
      throw new PoolActionError('This deposit is unavailable for recovery')
    await loadRecoveryCircuit()
    await register()
    const prepared = await session.prepareRageQuit({ commitment: note.commitment })
    if (!same(prepared.recipientAddress, owner) || !same(prepared.ragequitTx.to, poolContracts.poolAddress)) {
      throw new Error('Unexpected public recovery transaction')
    }
    const receipt = await submitAndWait(prepared.ragequitTx)
    if ((await vault.getNullifierValue(prepared.nullifierHash)) === 0n)
      throw new Error('Unverified recovery receipt')
    return receipt.txHash
  }

  async function redeem(mode: 'underlying' | 'aToken') {
    const shares = await sharesBalance()
    if (!shares) throw new PoolActionError('This wallet has no ppUSDC shares to redeem')
    if (mode === 'aToken') {
      return (
        await submitAndWait({
          to: usdc.ppUSDC,
          value: '0x0',
          data: token.encodeFunctionData('redeem', [shares, owner, owner]) as Hex
        })
      ).txHash
    }
    const allowance = await readUint(token, usdc.ppUSDC, 'allowance', [owner, usdc.zap])
    if (allowance < shares) {
      await submitAndWait({
        to: usdc.ppUSDC,
        value: '0x0',
        data: token.encodeFunctionData('approve', [usdc.zap, shares]) as Hex
      })
    }
    return (
      await submitAndWait({
        to: usdc.zap,
        value: '0x0',
        data: router.encodeFunctionData('redeemToUnderlying', [shares, owner]) as Hex
      })
    ).txHash
  }

  return {
    redeemValue,
    sharesBalance,
    assetFor,
    recoverable,
    preparePayment,
    relay,
    shield,
    recover,
    redeem,
    async sync() {
      // Scan the unsettled range from before discovery, which applies the SDK's finality gate.
      const finalized = await rpc.getFinalizedBlockNumber()
      const fromBlock =
        finalized.status === 'finalized'
          ? BigInt(finalized.blockNumber) + 1n
          : finalized.status === 'unsupported'
            ? BigInt(await rpc.getBlockNumber()) - 63n // The SDK uses 64 confirmations without a finalized tag.
            : undefined
      await session.discoverNotes()
      const notes = (await session.exportAccount()).notes.filter((note) => assetFor(note) !== undefined)
      if (!notes.some(recoverable)) return notes
      if (fromBlock === undefined) throw new PoolActionError('Could not check recent public recoveries')
      const head = await rpc.getBlockNumber()
      if (fromBlock > BigInt(head)) return notes
      const events = await vault.fetchRagequitEvents(hex(fromBlock > 0n ? fromBlock : 0n), head)
      const exits = new Map(
        events
          .filter((event) => same(event.ragequitter, owner))
          .map((event) => [hex32(event.commitment), hex32(event.nullifierHash)])
      )
      return notes.map((note) => {
        const nullifier = recoverable(note) && exits.get(hex32(note.commitment))
        return nullifier && nullifier === nullifierFor(note)
          ? { ...note, status: NoteStatus.EXIT_PENDING }
          : note
      })
    },
    async confirmed(reservation: RelayReservation) {
      if (!reservation.hash) return undefined
      const receipt = await client.getTransactionReceipt({ hash: reservation.hash as Hex }).catch(() => null)
      if (!receipt || !same(receipt.transactionHash, reservation.hash)) return undefined
      const logs = receipt.logs.map((log) => ({ ...log, blockNumber: hex(log.blockNumber) }))
      return paymentConfirmed(reservation, { status: receipt.status === 'success', logs })
        ? receipt.transactionHash
        : undefined
    },
    async spent(reservation: RelayReservation, block = 'latest') {
      const raw = await read('eth_call', [
        {
          to: poolContracts.poolAddress,
          data: spentNullifiers.encodeFunctionData('spentNullifiers', [reservation.nullifier])
        },
        block
      ])
      if (typeof raw !== 'string') throw new Error('Invalid Privacy Pools spend status')
      return BigInt(spentNullifiers.decodeFunctionResult('spentNullifiers', raw)[0]) > 0n
    }
  }
}

export type PoolOperations = ReturnType<typeof createPoolOperations>
