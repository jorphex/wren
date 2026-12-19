import EventEmitter from 'events'
import crypto from 'crypto'
import log from 'electron-log'
import { v4 as uuid } from 'uuid'
import { isAddress, keccak256 } from 'ethers'
import { recoverTypedSignature, SignTypedDataVersion } from '@metamask/eth-sig-util'
import { addHexPrefix, intToHex } from '@ethereumjs/util'
import { isPoolKeyPayload } from '../privacyPools/key'

import store from '../store'
import { requireStoreAction } from '../store/action'
import { commitMainState } from '../store/persist'
import packageFile from '../../package.json'

import proxyConnection from './proxy'
import accounts, {
  AccountRequest,
  TransactionRequest,
  type TransactionSubmissionContext,
  SignTypedDataRequest,
  AddChainRequest,
  SwitchChainRequest,
  AddTokenRequest,
  WalletCallsClaimEvidence,
  WalletCallsRequest
} from '../accounts'
import type { AnyAccountRequest } from '../accounts/types'
import { SignerUserRejectedError } from '../signers/errors'

import FrameAccount from '../accounts/Account'
import Chains, { Chain } from '../chains'
import { createRpcProvider, estimateL1GasCost } from '../chains/optimism'
import reveal from '../reveal'
import { getSignerType, isWatchOnlyAccountType, Type as SignerType } from '../../resources/domain/signer'
import { getSignerCapabilities } from '../signers/capabilities'
import { TransactionData } from '../../resources/domain/transaction'
import { parseRpcQuantity, toRpcQuantity } from '../../resources/domain/transaction/quantity'
import {
  assertTransactionFunding,
  isWalletCallFundingError,
  TransactionFundingError,
  TRANSACTION_FUNDING_UNAVAILABLE,
  walletCallFundingEvidence,
  WalletCallFundingError,
  WALLET_CALL_FUNDING_ERROR,
  WALLET_CALL_FUNDING_UNAVAILABLE
} from '../../resources/domain/transaction/funding'
import { populate as populateTransaction, maxFee, classifyTransaction } from '../transaction'
import { transactionSigningIntent, verifySignedTransaction } from '../transaction/signedTransaction'
import { capitalize } from '../../resources/utils'
import { ApprovalType } from '../../resources/constants'
import { createObserver as AssetsObserver, loadAssets } from './assets'
import { formatErc7811Assets, parseAssetsRequest } from './assets/erc7811'
import { getTypedDataContext, parseTypedMessage } from '../../resources/domain/typedData'
import { parseAddChainRequest, parseChainRequestId } from './chainRequests'
import { parseWatchAssetRequest } from './watchAsset'
import {
  findUnsupportedRequiredMethod,
  grantedAccountPermission,
  parseGetPermissions,
  parseRequestPermissions,
  requestedAccountPermission
} from './permissions'
import Erc20Contract from '../contracts/erc20'
import { MAX_ERC1046_METADATA_BYTES, reconcileErc1046TokenData, resolveErc1046Metadata } from './erc1046'
import createIpfs from '../nebula/ipfs'
import { externalAllowed, externalFetch, externalRequestSignal } from '../externalServices'
import { getOriginAccess, hasOriginCapability, requestOriginAccess } from '../api/origins'
import { parseCallsStatus, parseGetCapabilities, parseSendCalls, parseShowCallsStatus } from './walletCalls'
import { WalletCallLifecycleController } from './walletCallLifecycle'
import { prepareWalletCallBatch } from './walletCallPreparation'
import { snapshotPreparedWalletCallExecutionInput } from './walletCallPreparedExecution'
import walletCallBatchLedger from './walletCallLedger'
import { executeWalletCallRuntime } from './walletCallRuntime'
import walletCallEvidenceRuntime from './walletCallEvidenceRuntime'
import { showWalletCallStatus } from './walletCallStatusView'
import { isUnsafeRpcForwardingMethod, unsupportedRawTransactionFamily } from './rpcForwarding'
import { getRequestSignal, inheritRequestSignal } from './requestSignal'
import { summarizeRpcError } from '../security/rpcLogging'
import { isRecoverableAccountCodeEvidenceError, simulateWalletCalls } from '../transaction/simulation'
import { assertDappGuardrailReviewStable, guardrailWarningData, reviewDappGuardrail } from './dappGuardrails'
import {
  isCurrentPreAccessSwitchOriginAuthorized,
  isCurrentRequestOriginAuthorized
} from '../rpc/requestAuthorization'

import { Subscription, SubscriptionType, hasSubscriptionPermission } from './subscriptions'
import {
  checkExistingNonceGas,
  ecRecover,
  feeTotalOverMax,
  gasFees,
  getRawTx,
  getSignedAddress,
  resError
} from './helpers'

import {
  createChainsObserver as ChainsObserver,
  createOriginChainObserver as OriginChainObserver,
  getActiveChains
} from './chains'
import {
  EIP2612TypedData,
  ApprovalData,
  LegacyTypedData,
  MessageSigningMethod,
  PermitSignatureRequest,
  ReplacementType,
  RequestStatus,
  SignRequest,
  TypedData,
  TypedMessage
} from '../accounts/types'
import * as sigParser from '../signatures'
import { parseMessageRequest } from '../signatures/message'
import { hasAddress } from '../../resources/domain/account'
import { isLegacyRequestEnvelope, normalizeTransactionChainId } from '../requests'
import { chainUsesOptimismFees } from '../../resources/utils/chains'
import {
  FRAME_SEND_ORIGIN,
  WREN_DEPLOY_ORIGIN,
  WREN_INTERNAL_ORIGIN,
  originIdForName
} from '../../resources/domain/origin'
import { privacyPoolsOriginId } from '../../resources/domain/privacyPoolContracts'
import {
  buildSweepBalanceCall,
  createSweepEvidence,
  parseSweepBalanceResult,
  snapshotSweepSelection,
  type SweepDraft
} from '../../resources/domain/sweep'
import {
  assertManagedSweepCallEvidence,
  assertManagedSweepQuoteStable,
  assertManagedSweepSimulationSucceeded,
  buildManagedSweepQuote,
  ManagedSweepError,
  ManagedSweepQuoteStore,
  publicManagedSweepQuote,
  type ManagedSweepPublicQuote
} from './managedSweep'

import type { TokenData } from '../contracts/erc20'
import type { Origin, Token } from '../store/state'
import type { NativeMaxTrustedMetadata } from '../send/max'
import recentRecipientsRuntime from '../recentRecipients/runtime'
import { recordSubmittedTokenApproval } from '../tokenApprovals/runtime'
import { approvalRevocationTarget, revokeScopedApprovalData } from '../tokenApprovals/authority'
import type { DeploymentTrustedMetadata } from '../deployment'
import { snapshotDeploymentMetadata } from '../deployment/metadata'

const SUPPORTED_TRANSACTION_PARAMS = new Set([
  'nonce',
  'gasPrice',
  'gas',
  'maxPriorityFeePerGas',
  'maxFeePerGas',
  'gasLimit',
  'from',
  'to',
  'data',
  'value',
  'chainId',
  'type',
  'accessList'
])

interface RequiredApproval {
  type: ApprovalType
  data: ApprovalData
}

export interface TransactionMetadata {
  tx: TransactionData
  approvals: RequiredApproval[]
}

const storeApi = {
  getOrigin: (id: string) => store('main.origins', id) as Origin
}

const getAccounts = () => accounts
const MAX_TOKEN_NAME_LENGTH = 128
const MAX_TOKEN_SYMBOL_LENGTH = 32
const TOKEN_METADATA_TIMEOUT_MS = 15_000
const tokenMetadataIpfs = createIpfs(MAX_ERC1046_METADATA_BYTES, { fetch: externalFetch('ipfs') })
const TRANSACTION_HASH = /^0x[0-9a-fA-F]{64}$/
const BROADCAST_CALLBACK_TIMEOUT_MS = 15_000
const SUBMISSION_UNCONFIRMED = 'submission-unconfirmed'

function submissionUnconfirmedError(message: string, hash: string) {
  return Object.assign(new Error(message), {
    code: SUBMISSION_UNCONFIRMED,
    data: { code: SUBMISSION_UNCONFIRMED, hash }
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Token metadata request timed out')), timeoutMs)
    timer.unref()
  })

  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function customToken(address: Address, chainId: number, tokenData: TokenData): Token | undefined {
  const name = tokenData.name.trim()
  const symbol = tokenData.symbol.trim()
  const decimals = tokenData.decimals

  if (
    !name ||
    name.length > MAX_TOKEN_NAME_LENGTH ||
    !symbol ||
    symbol.length > MAX_TOKEN_SYMBOL_LENGTH ||
    !tokenData.totalSupply ||
    typeof decimals !== 'number' ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 255
  ) {
    return
  }

  return { chainId, name, address, symbol, decimals, logoURI: '' }
}

const getPayloadOrigin = ({ _origin }: RPCRequestPayload) => storeApi.getOrigin(_origin)

function snapshotNativeMaxMetadata(metadata: NativeMaxTrustedMetadata): NativeMaxTrustedMetadata {
  const snapshot = JSON.parse(JSON.stringify(metadata)) as NativeMaxTrustedMetadata
  Object.freeze(snapshot.evidence.fee)
  Object.freeze(snapshot.evidence)
  return Object.freeze(snapshot)
}

function snapshotRecentRecipientMetadata(metadata: TransactionRequest['recentRecipient']) {
  if (!metadata || typeof metadata.address !== 'string' || !isAddress(metadata.address)) {
    throw new Error('Invalid recent-recipient metadata')
  }
  return Object.freeze({ address: metadata.address.toLowerCase() })
}

export class Provider extends EventEmitter {
  connected = false
  connection = Chains
  private pendingAssetSuggestions = new Set<string>()
  private pendingErc1046Suggestions = new Map<string, Promise<Token>>()
  private managedSweepQuotes = new ManagedSweepQuoteStore(uuid)
  private nativeMaxRevalidator?: (
    metadata: NativeMaxTrustedMetadata,
    transaction: TransactionData
  ) => Promise<void>

  handlers: Record<string, RPCRequestCallback> = {}
  private handlerAbortCleanup = new Map<string, () => void>()
  subscriptions: { [key in SubscriptionType]: Subscription[] } = {
    accountsChanged: [],
    assetsChanged: [],
    chainChanged: [],
    chainsChanged: [],
    networkChanged: []
  }

  constructor() {
    super()

    this.connection.on('connect', (...args) => {
      this.connected = true
      this.emit('connect', ...args)
    })

    this.connection.on('close', () => {
      this.connected = false
    })

    this.connection.on('data', (chain, ...args) => {
      if ((args[0] || {}).method === 'eth_subscription') {
        this.emit('data:subscription', args[0], chain)
      }

      this.emit(`data:${chain.type}:${chain.id}`, ...args)
    })

    this.connection.on('error', (chain, err) => {
      log.error('RPC connection error', { chain, ...summarizeRpcError(err) })
    })

    this.connection.on('update', (chain: Chain, event) => {
      if (event.type === 'fees') {
        const accountsState = getAccounts()
        if (accountsState && typeof accountsState.updatePendingFees === 'function') {
          void accountsState.updatePendingFees(chain.id)
        }
      }

      if (event.type === 'status') {
        this.emit(`status:${chain.type}:${chain.id}`, event.status)
      }
    })

    proxyConnection.on('provider:send', (payload: RPCRequestPayload) => {
      const { id, method } = payload
      this.send(payload, ({ error, result }) => {
        proxyConnection.emit('payload', { id, method, error, result })
      })
    })

    proxyConnection.on('provider:subscribe', (payload: RPC.Subscribe.Request) => {
      const subId = this.createSubscription(payload)
      const { id, jsonrpc } = payload

      proxyConnection.emit('payload', { id, jsonrpc, result: subId })
    })

    this.getNonce = this.getNonce.bind(this)
  }

  registerNativeMaxRevalidator(
    revalidator: (metadata: NativeMaxTrustedMetadata, transaction: TransactionData) => Promise<void>
  ) {
    if (typeof revalidator !== 'function') throw new Error('Invalid native Max revalidator')
    if (this.nativeMaxRevalidator) throw new Error('Native Max revalidator is already registered')
    this.nativeMaxRevalidator = revalidator
  }

  prepareDappGuardrailReview(request: AnyAccountRequest) {
    const review = reviewDappGuardrail(request)
    if (!review) return
    request.guardrail = {
      fingerprint: review.fingerprint,
      mode: review.mode,
      violations: review.violations.map(({ code, field, message }) => ({ code, field, message }))
    }
    const warning = guardrailWarningData(review)
    if (typeof accounts.syncDappGuardrailApproval === 'function') {
      accounts.syncDappGuardrailApproval(request, warning)
    } else if (warning) {
      throw new Error('Dapp guardrail approval state is unavailable')
    }
    return review
  }

  assertDappGuardrailReview(request: AnyAccountRequest) {
    const authorized = isCurrentRequestOriginAuthorized(
      request,
      store('main.permissions', request.account) || {},
      {
        origins: store('main.origins') || {},
        extensionCredentials: store('main.extensionCredentials') || {},
        nativePeerCredentials: store('main.nativePeerCredentials') || {}
      }
    )
    if (!authorized) {
      throw Object.assign(new Error('Request origin is no longer authorized'), { code: 4100 })
    }
    return assertDappGuardrailReviewStable(request)
  }

  private assertManagedSendRuntimeAuthorization(request: TransactionRequest | WalletCallsRequest) {
    const isNativeMax = 'nativeMax' in request && Boolean(request.nativeMax)
    const hasRecentRecipient = 'recentRecipient' in request && Boolean(request.recentRecipient)
    const hasDeployment = 'deployment' in request && Boolean(request.deployment)
    const isManagedSweep = 'managedSweep' in request && Boolean(request.managedSweep)
    const isManagedSend =
      request.type === 'transaction' && request.origin === originIdForName(FRAME_SEND_ORIGIN)
    const isManagedDeployment =
      request.type === 'transaction' && request.origin === originIdForName(WREN_DEPLOY_ORIGIN)
    if (
      !isNativeMax &&
      !hasRecentRecipient &&
      !hasDeployment &&
      !isManagedSweep &&
      !isManagedSend &&
      !isManagedDeployment
    ) {
      return
    }
    const rawChainId = request.type === 'walletCalls' ? request.chainId : request.data.chainId
    let chainId: number
    try {
      chainId = Number(parseRpcQuantity(rawChainId))
    } catch {
      chainId = 0
    }
    const authorized =
      request.type === 'walletCalls'
        ? this.managedSweepOriginAuthorized(request.account, chainId, request.origin)
        : hasDeployment || isManagedDeployment
          ? this.managedDeploymentOriginAuthorized(request.account, chainId, request.origin)
          : this.managedSendOriginAuthorized(request.account, chainId, request.origin)
    if (!authorized) {
      const managedName = hasDeployment || isManagedDeployment ? 'Wren Deploy' : 'Wren Send'
      throw Object.assign(new Error(`Managed ${managedName} request is no longer authorized`), { code: 4100 })
    }
    if (isManagedDeployment) {
      if (!request.deployment) {
        throw Object.assign(new Error('Managed Wren Deploy request is missing deployment evidence'), {
          code: 4100
        })
      }
      snapshotDeploymentMetadata(request.deployment, request.data)
    }
  }

  refreshDappGuardrails(accountId: string, originId: string) {
    accounts.dappGuardrailRequests(accountId, originId).forEach((request) => {
      try {
        this.prepareDappGuardrailReview(request)
      } catch (error) {
        const guardrailError = error as Error
        accounts.cancelUnapprovedRequestForAccount(accountId, request.handlerId, {
          code: 4100,
          message: guardrailError.message || 'Dapp guardrail blocked this request'
        })
      }
    })
  }

  accountsChanged(accounts: string[], originIds?: readonly string[]) {
    const address = accounts[0]
    const targetedOrigins = originIds ? new Set(originIds) : undefined

    this.subscriptions.accountsChanged.forEach((subscription) => {
      if (targetedOrigins && !targetedOrigins.has(subscription.originId)) return

      const visibleAccounts = hasSubscriptionPermission(
        SubscriptionType.ACCOUNTS,
        address,
        subscription.originId
      )
        ? accounts
        : []

      this.sendSubscriptionData(subscription.id, visibleAccounts)
    })
  }

  assetsChanged(address: string, assets: RPC.GetAssets.Assets) {
    this.subscriptions.assetsChanged
      .filter((subscription) =>
        hasSubscriptionPermission(SubscriptionType.ASSETS, address, subscription.originId)
      )
      .forEach((subscription) => {
        const visibleAssets = {
          nativeCurrency: assets.nativeCurrency.filter((asset) =>
            hasSubscriptionPermission(SubscriptionType.ASSETS, address, subscription.originId, asset.chainId)
          ),
          erc20: (assets.erc20 || []).filter((asset) =>
            hasSubscriptionPermission(SubscriptionType.ASSETS, address, subscription.originId, asset.chainId)
          )
        }
        this.sendSubscriptionData(subscription.id, { ...visibleAssets, account: address })
      })
  }

  chainChanged(chainId: number, originId: string) {
    const chain = intToHex(chainId)

    this.subscriptions.chainChanged
      .filter((subscription) => subscription.originId === originId)
      .forEach((subscription) => this.sendSubscriptionData(subscription.id, chain))
  }

  // fires when the list of available chains changes
  chainsChanged(address: string, chains: RPC.GetEthereumChains.Chain[]) {
    this.subscriptions.chainsChanged
      .filter((subscription) => hasSubscriptionPermission('chainsChanged', address, subscription.originId))
      .forEach((subscription) => this.sendSubscriptionData(subscription.id, chains))
  }

  networkChanged(netId: number | string, originId: string) {
    this.subscriptions.networkChanged
      .filter((subscription) => subscription.originId === originId)
      .forEach((subscription) => this.sendSubscriptionData(subscription.id, netId))
  }

  private sendSubscriptionData(subscription: string, result: unknown) {
    const payload: RPC.Susbcription.Response = {
      jsonrpc: '2.0',
      method: 'eth_subscription',
      params: { subscription, result }
    }

    proxyConnection.emit('payload', payload)
    this.emit('data:subscription', payload)
  }

  private respondToRequest(handlerId: string, response: RPCResponsePayload) {
    accounts.markRequestResponseSettled(handlerId)
    const handler = this.handlers[handlerId]
    this.handlerAbortCleanup.get(handlerId)?.()
    this.handlerAbortCleanup.delete(handlerId)
    delete this.handlers[handlerId]
    if (handler) handler(response)
  }

  getNetVersion(payload: RPCRequestPayload, res: RPCRequestCallback, targetChain: Chain) {
    const chain = store('main.networks.ethereum', targetChain.id)
    if (!chain?.on) {
      return resError(
        { message: `Wren is not connected to chain ${targetChain.id}`, code: 4901 },
        payload,
        res
      )
    }

    res({ id: payload.id, jsonrpc: payload.jsonrpc, result: targetChain.id.toString() })
  }

  getChainId(payload: RPCRequestPayload, res: RPCRequestCallback, targetChain: Chain) {
    const chain = store('main.networks.ethereum', targetChain.id)
    if (!chain?.on) {
      return resError(
        { message: `Wren is not connected to chain ${targetChain.id}`, code: 4901 },
        payload,
        res
      )
    }

    res({ id: payload.id, jsonrpc: payload.jsonrpc, result: intToHex(targetChain.id) })
  }

  declineRequest(req: AccountRequest) {
    const res = (data: RPCResponsePayload) => {
      this.respondToRequest(req.handlerId, data)
    }

    const payload = req.payload
    resError({ message: 'User rejected the request', code: 4001 }, payload, res)
  }

  verifySignature(signed: string, message: string, address: string, cb: Callback<boolean>) {
    getSignedAddress(signed, message, (err, verifiedAddress) => {
      if (err) return cb(err)
      if ((verifiedAddress || '').toLowerCase() !== address.toLowerCase())
        return cb(new Error('Wren verifySignature: Failed ecRecover check'))
      cb(null, true)
    })
  }

  approveSign(req: SignRequest, cb: Callback<string>) {
    const res = (data: RPCResponsePayload) => {
      this.respondToRequest(req.handlerId, data)
    }

    let storedRequest: AccountRequest | undefined
    try {
      storedRequest = accounts.getActiveRequestForAccount(req.account, req.handlerId)
    } catch (_) {
      storedRequest = undefined
    }
    if (!storedRequest || storedRequest.type !== 'sign') {
      const error = new Error('Message signing request is no longer available')
      resError(error.message, req.payload, res)
      return cb(error)
    }
    const signRequest = storedRequest as SignRequest
    if (
      !Array.isArray(signRequest.approvals) ||
      signRequest.approvals.some((approval) => !approval.approved)
    ) {
      return cb(new Error('Message signature approval state is missing or unconfirmed'))
    }

    const { payload, data } = signRequest
    const address = signRequest.account
    const message = data.rawMessage

    accounts.signMessage(
      address,
      message,
      (err, signed) => {
        if (err) {
          resError(err, payload, res)
          cb(err, undefined)
        } else {
          const signature = signed || ''
          this.verifySignature(signature, message, address, (err) => {
            if (err) {
              resError(err.message, payload, res)
              cb(err)
            } else {
              res({ id: payload.id, jsonrpc: payload.jsonrpc, result: signature })
              cb(null, signature)
            }
          })
        }
      },
      () => this.assertDappGuardrailReview(signRequest)
    )
  }

  approveSignTypedData(req: SignTypedDataRequest, cb: Callback<string>) {
    const res = (data: RPCResponsePayload) => {
      this.respondToRequest(req.handlerId, data)
    }

    if (!Array.isArray(req.approvals) || req.approvals.some((approval) => !approval.approved)) {
      return cb(new Error('Typed signature approval state is missing or unconfirmed'))
    }

    let storedRequest: AccountRequest | undefined
    try {
      storedRequest = accounts.getActiveRequestForAccount(req.account, req.handlerId)
    } catch (_) {
      storedRequest = undefined
    }
    if (
      !storedRequest ||
      (storedRequest.type !== 'signTypedData' && storedRequest.type !== 'signErc20Permit')
    ) {
      return cb(new Error('Typed signature request is no longer available'))
    }
    const signRequest = storedRequest as SignTypedDataRequest
    if (
      !Array.isArray(signRequest.approvals) ||
      signRequest.approvals.some((approval) => !approval.approved)
    ) {
      return cb(new Error('Typed signature approval state is missing or unconfirmed'))
    }

    const { payload, typedMessage } = signRequest
    const [address] = payload.params
    if (typeof address !== 'string') return cb(new Error('Typed signature address is missing'))

    accounts.signTypedData(
      address,
      typedMessage,
      (err, signature = '') => {
        if (err) {
          resError(err, payload, res)
          cb(err)
        } else {
          try {
            const recoveredAddress = recoverTypedSignature({ ...typedMessage, signature })
            if (recoveredAddress.toLowerCase() !== address.toLowerCase()) {
              throw new Error('TypedData signature verification failed')
            }

            res({ id: payload.id, jsonrpc: payload.jsonrpc, result: signature })
            cb(null, signature)
          } catch (e) {
            const err = e as Error
            resError(err.message, payload, res)

            cb(err)
          }
        }
      },
      () => this.assertDappGuardrailReview(signRequest)
    )
  }

  async getL1GasCost(txData: TransactionData) {
    const { chainId, type, ...tx } = txData

    const txRequest = {
      ...tx,
      type: parseInt(type, 16),
      chainId: parseInt(chainId, 16)
    }

    const connection = this.connection.connections['ethereum'][txRequest.chainId]
    const activeConnection = connection?.active || connection?.primary || connection?.secondary
    const connectedProvider = activeConnection?.connected ? activeConnection.provider : undefined

    if (!connectedProvider) {
      return 0n
    }

    return estimateL1GasCost(createRpcProvider(connectedProvider), txRequest)
  }

  signAndSend(
    req: TransactionRequest,
    cb: Callback<string>,
    earnSignal = req.yearnRequiresVaultData ? externalRequestSignal('earn') : undefined
  ) {
    const handlerId = req.handlerId
    const accountId = req.account
    const activityId = req.activityId
    const rawTx = req.data
    const res = (data: RPCResponsePayload) => {
      this.respondToRequest(handlerId, data)
    }

    const payload = req.payload
    const maxTotalFee = maxFee(rawTx)

    if (feeTotalOverMax(rawTx, maxTotalFee)) {
      const chainId = parseInt(rawTx.chainId)
      const symbol = store(`main.networks.ethereum.${chainId}.symbol`)
      const displayAmount = symbol ? ` (${maxTotalFee / 10n ** 18n} ${symbol})` : ''

      const err = `Max fee is over hard limit${displayAmount}`

      resError(err, payload, res)
      cb(new Error(err))
    } else {
      let signingIntent: ReturnType<typeof transactionSigningIntent> | undefined
      let signerReturned = false
      const assertActiveRequest = () => {
        try {
          if (
            accounts.getActiveRequestForAccount(accountId, handlerId) === req &&
            req.data === rawTx &&
            (req.status === undefined || req.status === RequestStatus.Pending)
          )
            return
        } catch {
          // Removed requests have no active review.
        }
        throw new SignerUserRejectedError('Transaction request was cancelled')
      }
      accounts.signTransactionForAccount(
        accountId,
        rawTx,
        (err, signedTx) => {
          if (signerReturned) return
          signerReturned = true
          // Sign Transaction
          if (err) {
            // A fresh account-code check happens before the signer is invoked. Keep the
            // original request responder alive when that check needs to be repeated so
            // the user can review fresh evidence and retry the same request.
            if (!isRecoverableAccountCodeEvidenceError(err)) resError(err, payload, res)
            cb(err)
          } else {
            try {
              assertActiveRequest()
            } catch (error) {
              return cb(error as Error)
            }
            try {
              this.assertYearnReviewAllowed(req, earnSignal)
              this.assertManagedSendRuntimeAuthorization(req)
              this.assertDappGuardrailReview(req)
            } catch (error) {
              resError(error as Error, payload, res)
              return cb(error as Error)
            }
            let verifiedBytes: string
            try {
              if (!signingIntent) throw new Error('Missing transaction signing intent')
              verifiedBytes = verifySignedTransaction(signedTx, signingIntent)
            } catch {
              const error = new Error(
                'Signed transaction does not match the approved transaction. Nothing was sent.'
              )
              resError(error, payload, res)
              return cb(error)
            }
            const signedHash = keccak256(verifiedBytes)
            accounts.setTxSigned(
              handlerId,
              (err) => {
                if (err) return cb(err)
                const submissionContext = accounts.transactionSubmissionContext(handlerId, accountId)
                if (!submissionContext) {
                  if (activityId) accounts.releaseOperationLifecycleAdmission(activityId)
                  const error = new Error('Transaction monitoring context is unavailable')
                  resError(error, payload, res)
                  return cb(error)
                }
                const broadcastAdmitted = accounts.admitTxBroadcast(
                  handlerId,
                  signedHash,
                  accountId,
                  submissionContext
                )
                if (!broadcastAdmitted) {
                  if (activityId) accounts.releaseOperationLifecycleAdmission(activityId)
                  const error = new Error(
                    'Transaction monitoring could not be prepared. No additional broadcast was made.'
                  )
                  resError(error, payload, res)
                  return cb(error)
                }
                try {
                  commitMainState(store('main'))
                } catch (error) {
                  accounts.cancelTxBroadcastAdmission(submissionContext, signedHash)
                  log.error('Pre-broadcast transaction recovery could not be committed', {
                    ...summarizeRpcError(error)
                  })
                  const persistenceError = new Error(
                    'Transaction monitoring could not be persisted. Nothing was broadcast.'
                  )
                  resError(persistenceError, payload, res)
                  return cb(persistenceError)
                }
                let monitoringStarted = false
                const startBroadcastMonitoring = () => {
                  if (monitoringStarted) return
                  monitoringStarted = true
                  accounts.startTxBroadcastMonitoring(submissionContext)
                }
                let transportSettled = false
                let callbackSettled = false
                const settleCallback = (error: Error | null, result?: string) => {
                  if (callbackSettled) return
                  callbackSettled = true
                  cb(error, result)
                }
                const commitSubmissionLifecycle = (
                  message: string,
                  admit: (context: TransactionSubmissionContext) => boolean
                ) => {
                  const admitted = admit(submissionContext)
                  if (!admitted) {
                    log.error('Transaction lifecycle could not be admitted after broadcast', {
                      handlerId
                    })
                    return false
                  }
                  try {
                    commitMainState(store('main'))
                  } catch (error) {
                    log.error(message, { ...summarizeRpcError(error) })
                  }
                  return true
                }
                const markSubmissionUnclear = () =>
                  commitSubmissionLifecycle(
                    'Unconfirmed transaction restart recovery could not be committed',
                    (context) => accounts.setTxSubmissionUnclear(handlerId, signedHash, accountId, context)
                  )
                const callbackTimer = setTimeout(() => {
                  if (transportSettled) return
                  markSubmissionUnclear()
                  const error = submissionUnconfirmedError(
                    'Transaction submission response timed out. Wren is checking the signed transaction hash.',
                    signedHash
                  )
                  resError(error, payload, res)
                  settleCallback(error)
                }, BROADCAST_CALLBACK_TIMEOUT_MS)
                callbackTimer.unref?.()

                try {
                  recordSubmittedTokenApproval(rawTx, signedHash)
                  this.connection.send(
                    {
                      id: payload.id,
                      jsonrpc: payload.jsonrpc,
                      method: 'eth_sendRawTransaction',
                      params: [verifiedBytes]
                    },
                    (response) => {
                      if (transportSettled) return
                      startBroadcastMonitoring()
                      transportSettled = true
                      clearTimeout(callbackTimer)
                      if (response.error) {
                        markSubmissionUnclear()
                        resError(response.error, payload, res)
                        const error = submissionUnconfirmedError(response.error.message, signedHash)
                        settleCallback(error)
                      } else {
                        if (
                          typeof response.result !== 'string' ||
                          !TRANSACTION_HASH.test(response.result) ||
                          response.result.toLowerCase() !== signedHash
                        ) {
                          markSubmissionUnclear()
                          const error = submissionUnconfirmedError(
                            'Invalid transaction hash response',
                            signedHash
                          )
                          resError(error.message, payload, res)
                          return settleCallback(error)
                        }
                        const lifecycleAdmitted = commitSubmissionLifecycle(
                          'Submitted transaction restart recovery could not be committed',
                          (context) =>
                            accounts.setTxSent(handlerId, response.result as string, accountId, context)
                        )
                        if (!lifecycleAdmitted) {
                          markSubmissionUnclear()
                        }
                        res(response)
                        settleCallback(null, response.result)
                      }
                    },
                    {
                      type: 'ethereum',
                      id: submissionContext.chainId
                    }
                  )
                  startBroadcastMonitoring()
                } catch (error) {
                  startBroadcastMonitoring()
                  if (transportSettled) return
                  transportSettled = true
                  clearTimeout(callbackTimer)
                  markSubmissionUnclear()
                  const broadcastError =
                    error instanceof Error ? error : new Error('Transaction submission failed')
                  resError(broadcastError, payload, res)
                  settleCallback(submissionUnconfirmedError(broadcastError.message, signedHash))
                }
              },
              accountId
            )
          }
        },
        (signerTransaction) => {
          this.assertYearnReviewAllowed(req, earnSignal)
          this.assertManagedSendRuntimeAuthorization(req)
          this.assertDappGuardrailReview(req)
          assertActiveRequest()
          signingIntent = transactionSigningIntent(signerTransaction)
        }
      )
    }
  }

  private withPreparationDeadline<T>(operation: Promise<T>, error: Error, timeoutMs = 15_000) {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(error), timeoutMs)
      timer.unref?.()
      operation.then(
        (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        (failure) => {
          clearTimeout(timer)
          reject(failure)
        }
      )
    })
  }

  // Bound fresh pre-sign reads, without retrying a signed broadcast.
  private sendPreSignRpc(payload: JSONRPCRequestPayload, res: RPCRequestCallback, targetChain: Chain) {
    let settled = false
    const finish: RPCRequestCallback = (response) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      this.connection.off('close', disconnected)
      this.connection.off('failover', disconnected)
      if (!response || typeof response !== 'object') {
        return resError({ code: -32603, message: 'Invalid network response' }, payload, res)
      }
      res(response)
    }
    const unavailable = () =>
      resError({ code: 4900, message: 'Network check unavailable. Try again.' }, payload, finish)
    const disconnected = (chain: Chain) => {
      if (chain.type === targetChain.type && Number(chain.id) === targetChain.id) unavailable()
    }
    const timer = setTimeout(unavailable, 15_000)
    timer.unref?.()
    this.connection.on('close', disconnected)
    this.connection.on('failover', disconnected)
    try {
      this.connection.send(payload, finish, targetChain)
    } catch {
      unavailable()
    }
  }

  async assertTransactionFunding(req: TransactionRequest) {
    const chainId = Number(parseRpcQuantity(req.data.chainId))
    if (!Number.isSafeInteger(chainId) || chainId <= 0) {
      throw new TransactionFundingError(
        TRANSACTION_FUNDING_UNAVAILABLE,
        'Network unavailable. Nothing was signed.'
      )
    }
    const l1Fee = chainUsesOptimismFees(chainId) ? req.chainData?.optimism?.l1Fees : '0x0'
    if (l1Fee === undefined || l1Fee === '') {
      throw new TransactionFundingError(
        TRANSACTION_FUNDING_UNAVAILABLE,
        'Network fee unavailable. Nothing was signed.'
      )
    }

    const available = await new Promise<unknown>((resolve, reject) => {
      // A node's pending balance may already apply the transaction being replaced,
      // which would double-count its value. Replacement affordability is therefore
      // checked against canonical balance; ordinary transactions use pending state
      // so earlier local/mempool spends are accounted for when the RPC supports it.
      const balanceTag = req.replacement ? 'latest' : 'pending'
      this.sendPreSignRpc(
        {
          id: Date.now(),
          jsonrpc: '2.0',
          method: 'eth_getBalance',
          params: [req.account, balanceTag]
        },
        (response) => {
          if (response.error) {
            reject(
              new TransactionFundingError(
                TRANSACTION_FUNDING_UNAVAILABLE,
                'Balance unavailable. Nothing was signed.'
              )
            )
          } else {
            resolve(response.result)
          }
        },
        { type: 'ethereum', id: chainId }
      )
    })

    return assertTransactionFunding(req.data, available, l1Fee)
  }

  assertYearnReviewAllowed(request: TransactionRequest, signal?: AbortSignal) {
    if (!request.yearnRequiresVaultData) return
    if (!externalAllowed('earn')) throw new Error('Earn vault data is off.')
    if (signal?.aborted) throw new Error('Earn vault data was turned off. Review the request again.')
  }

  approveTransactionRequest(req: TransactionRequest, cb: Callback<string>) {
    const failBeforeBroadcast = (request: TransactionRequest, error: Error) => {
      if (request.payload) {
        resError(error, request.payload, (response) => {
          this.respondToRequest(request.handlerId, response)
        })
      }
      cb(error)
    }

    const reviewPending = (request: TransactionRequest) =>
      request.simulation?.status === 'pending' || request.simulation?.advancedChecks?.status === 'pending'

    if (reviewPending(req)) {
      return failBeforeBroadcast(req, new Error('Transaction safety checks are still pending'))
    }

    if ((req.approvals || []).some((approval) => !approval.approved)) {
      return failBeforeBroadcast(req, new Error('Transaction has an unconfirmed required approval'))
    }

    let storedRequest: AccountRequest | undefined
    try {
      storedRequest = accounts.getActiveRequestForAccount(req.account, req.handlerId)
    } catch (_) {
      storedRequest = undefined
    }
    if (!storedRequest || storedRequest.type !== 'transaction') {
      return failBeforeBroadcast(req, new Error('Transaction request is no longer available'))
    }
    const transactionRequest = storedRequest as TransactionRequest
    const earnSignal = transactionRequest.yearnRequiresVaultData ? externalRequestSignal('earn') : undefined
    try {
      this.assertYearnReviewAllowed(transactionRequest)
    } catch (error) {
      return failBeforeBroadcast(transactionRequest, error as Error)
    }
    const approvedStatus = transactionRequest.status
    if (reviewPending(transactionRequest)) {
      return failBeforeBroadcast(transactionRequest, new Error('Transaction safety checks are still pending'))
    }
    if ((transactionRequest.approvals || []).some((approval) => !approval.approved)) {
      return failBeforeBroadcast(
        transactionRequest,
        new Error('Transaction has an unconfirmed required approval')
      )
    }

    const signAndSend = (requestToSign: TransactionRequest) => {
      log.info('approveRequest', {
        handlerId: requestToSign.handlerId,
        type: requestToSign.type
      })
      const chainId = Number(parseRpcQuantity(requestToSign.data.chainId))
      const fundingCheck =
        Number.isSafeInteger(chainId) && chainId > 0 && chainUsesOptimismFees(chainId)
          ? accounts.updatePendingFees(chainId).then(() => this.assertTransactionFunding(requestToSign))
          : this.assertTransactionFunding(requestToSign)
      void this.withPreparationDeadline(
        fundingCheck,
        new TransactionFundingError(TRANSACTION_FUNDING_UNAVAILABLE, 'Funding check unavailable. Try again.')
      ).then(
        async () => {
          if (requestToSign.nativeMax) {
            try {
              if (!this.nativeMaxRevalidator) throw new Error('Native Max safety recheck is unavailable')
              await this.withPreparationDeadline(
                this.nativeMaxRevalidator(requestToSign.nativeMax, requestToSign.data),
                new Error('Maximum-send check unavailable')
              )
            } catch {
              failBeforeBroadcast(
                requestToSign,
                new Error(
                  'Maximum-send quote changed or expired. Nothing was signed or sent; request a fresh Max quote.'
                )
              )
              return
            }
          }
          try {
            const current = accounts.getActiveRequestForAccount(
              requestToSign.account,
              requestToSign.handlerId
            )
            if (
              current !== requestToSign ||
              current.status !== approvedStatus ||
              (current.status !== undefined && current.status !== RequestStatus.Pending)
            ) {
              throw new SignerUserRejectedError('Transaction request was cancelled')
            }
            if (earnSignal) this.signAndSend(requestToSign, cb, earnSignal)
            else this.signAndSend(requestToSign, cb)
          } catch (error) {
            cb(error as Error)
          }
        },
        (error) => cb(error as Error)
      )
    }

    accounts.lockRequest(transactionRequest.handlerId, transactionRequest.account)

    if (transactionRequest.data.nonce) {
      if (!transactionRequest.replacement) return signAndSend(transactionRequest)
      void accounts.recheckReplacementRequest(transactionRequest).then(
        () => signAndSend(transactionRequest),
        (error) => failBeforeBroadcast(transactionRequest, error as Error)
      )
      return
    }

    this.getNonce(transactionRequest.data, (response) => {
      if (response.error) {
        this.respondToRequest(transactionRequest.handlerId, response)

        return cb(new Error(response.error.message))
      }

      if (typeof response.result !== 'string' || parseRpcQuantity(response.result) === undefined) {
        return failBeforeBroadcast(transactionRequest, new Error('Invalid transaction nonce response'))
      }
      let currentRequest: AccountRequest | undefined
      try {
        currentRequest = accounts.getActiveRequestForAccount(
          transactionRequest.account,
          transactionRequest.handlerId
        )
      } catch {
        currentRequest = undefined
      }
      if (!currentRequest || currentRequest.status !== RequestStatus.Pending) {
        return cb(new SignerUserRejectedError('Transaction request was cancelled'))
      }
      const updatedReq = accounts.updateNonce(
        transactionRequest.handlerId,
        response.result,
        transactionRequest.account
      )

      if (updatedReq) {
        signAndSend(updatedReq)
      } else {
        log.error(`could not find request with handlerId="${transactionRequest.handlerId}"`)
        failBeforeBroadcast(transactionRequest, new Error('could not find request'))
      }
    })
  }

  private addRequestHandler(res: RPCRequestCallback) {
    const signal = getRequestSignal(res)
    if (signal?.aborted) return

    const handlerId: string = uuid()
    this.handlers[handlerId] = res

    if (signal) {
      const abort = () => {
        delete this.handlers[handlerId]
        this.handlerAbortCleanup.delete(handlerId)
      }
      signal.addEventListener('abort', abort, { once: true })
      this.handlerAbortCleanup.set(handlerId, () => signal.removeEventListener('abort', abort))
    }

    return handlerId
  }

  private createWalletCallLifecycle() {
    return new WalletCallLifecycleController({
      ledger: walletCallBatchLedger,
      accounts: {
        addRequestForAccount: (accountId, request, responder) => {
          this.prepareDappGuardrailReview(request)
          return accounts.addRequestForAccount(accountId, request, responder)
        },
        claimWalletCallsRequestWithResponse: (...args) =>
          accounts.claimWalletCallsRequestWithResponse(...args),
        settleWalletCallsRequest: (...args) => accounts.settleWalletCallsRequest(...args)
      },
      execute: async (input, handlerId) => {
        const request = accounts.getRequestForAccount<WalletCallsRequest>(input.account, handlerId)
        const recentRecipientCandidate =
          input.managedSweep && request.activityId
            ? Object.freeze({
                operationId: request.activityId,
                address: input.managedSweep.recipient
              })
            : undefined
        if (recentRecipientCandidate) recentRecipientsRuntime.track(recentRecipientCandidate)

        try {
          return await executeWalletCallRuntime(input, {
            accounts,
            connection: this.connection,
            ledger: walletCallBatchLedger,
            recordSubmittedApproval: recordSubmittedTokenApproval,
            evidenceAvailable: () => walletCallEvidenceRuntime.wake(),
            assertBeforeSign: () => {
              const request = accounts.getRequestForAccount<WalletCallsRequest>(input.account, handlerId)
              this.assertManagedSendRuntimeAuthorization(request)
              this.assertDappGuardrailReview(request)
            },
            revalidateBeforeCall: async (transaction, index) => {
              if (!input.managedSweep) return
              const request = accounts.getRequestForAccount<WalletCallsRequest>(input.account, handlerId)
              if (
                !request.managedSweep ||
                JSON.stringify(request.managedSweep) !== JSON.stringify(input.managedSweep)
              ) {
                throw new ManagedSweepError('managed-sweep-changed', 'Managed sweep evidence changed')
              }
              await this.revalidateManagedSweepCall(request, transaction, index)
            },
            recordSubmittedTarget: (address, submittedAt) => {
              try {
                requireStoreAction('recordOutboundAddresses')(
                  store('main.instanceId'),
                  [address],
                  submittedAt
                )
              } catch (error) {
                log.warn('Wallet-call address memory could not be updated', {
                  error: error instanceof Error ? error.message : String(error)
                })
              }
            }
          })
        } catch (error) {
          if (recentRecipientCandidate) {
            try {
              if (
                !walletCallBatchLedger.getByOperationId(recentRecipientCandidate.operationId)?.transactions
                  .length
              ) {
                recentRecipientsRuntime.forget(recentRecipientCandidate.operationId)
              }
            } catch {
              // Recipient convenience cleanup must not replace the authoritative execution error.
            }
          }
          throw error
        }
      },
      reportError: (error) => log.error('Wallet-call lifecycle error', error)
    })
  }

  sendWalletCalls(payload: RPCRequestPayload, res: RPCRequestCallback) {
    try {
      const access = getOriginAccess(payload)
      const currentAccount = accounts.current()
      if (!access || !currentAccount || currentAccount.id.toLowerCase() !== access.address.toLowerCase()) {
        throw { code: 4100, message: 'Wallet-call account is no longer selected' }
      }

      const request = parseSendCalls(payload.params)
      if (request.from && request.from !== currentAccount.id.toLowerCase()) {
        throw { code: 4100, message: 'Wallet-call sender is not the selected account' }
      }

      const chainId = Number(BigInt(request.chainId))
      if (!hasOriginCapability(payload, { method: payload.method, chainId: request.chainId })) {
        throw { code: 4100, message: 'Origin is not authorized for wallet calls' }
      }
      if (!this.walletCallChainAvailable(chainId)) {
        throw { code: 5710, message: `Unsupported chain id: ${request.chainId}` }
      }

      return this.createWalletCallLifecycle().admit(
        {
          handlerId: uuid(),
          origin: payload._origin,
          account: currentAccount.id,
          payload
        },
        res
      )
    } catch (error) {
      return resError(error as EVMError, payload, res)
    }
  }

  private walletCallsRpcQuantity(
    chainId: number,
    method: 'eth_getBalance' | 'eth_getTransactionCount',
    account: string
  ) {
    return new Promise<string>((resolve, reject) => {
      this.sendPreSignRpc(
        { id: Date.now(), jsonrpc: '2.0', method, params: [account, 'pending'] },
        (response) => {
          const quantity = response.error ? undefined : parseRpcQuantity(response.result)
          if (quantity === undefined) {
            reject(
              new WalletCallFundingError(
                WALLET_CALL_FUNDING_UNAVAILABLE,
                method === 'eth_getBalance'
                  ? 'The account balance could not be verified. Nothing was signed or sent.'
                  : 'The wallet-call nonce could not be verified. Nothing was signed or sent.'
              )
            )
          } else {
            resolve(toRpcQuantity(quantity))
          }
        },
        { type: 'ethereum', id: chainId }
      )
    })
  }

  private walletCallsRpcCall(chainId: number, to: string, data: string) {
    return new Promise<string>((resolve, reject) => {
      this.sendPreSignRpc(
        {
          id: Date.now(),
          jsonrpc: '2.0',
          method: 'eth_call',
          params: [{ to, data }, 'pending']
        },
        (response) => {
          if (response.error || typeof response.result !== 'string') {
            reject(new Error('Pending token balance could not be verified'))
          } else {
            resolve(response.result)
          }
        },
        { type: 'ethereum', id: chainId }
      )
    })
  }

  private walletCallsPendingTokenBalance(chainId: number, token: string, account: string) {
    const call = buildSweepBalanceCall(token, account)
    return this.walletCallsRpcCall(chainId, call.to, call.data).then((result) =>
      toRpcQuantity(parseSweepBalanceResult(result))
    )
  }

  private async walletCallsL1Fees(chainId: number, transactions: readonly TransactionData[]) {
    if (!chainUsesOptimismFees(chainId)) return transactions.map(() => '0x0')

    const connection = this.connection.connections['ethereum'][chainId]
    const activeConnection = connection?.active || connection?.primary || connection?.secondary
    const connectedProvider = activeConnection?.connected ? activeConnection.provider : undefined
    if (!connectedProvider) {
      throw new WalletCallFundingError(
        WALLET_CALL_FUNDING_UNAVAILABLE,
        'The network data fees could not be verified. Nothing was signed or sent.'
      )
    }

    try {
      const rpcProvider = createRpcProvider(connectedProvider)
      return await Promise.all(
        transactions.map(async ({ chainId: _chainId, type, ...transaction }) =>
          toRpcQuantity(
            await estimateL1GasCost(rpcProvider, {
              ...transaction,
              type: parseInt(type, 16),
              chainId
            })
          )
        )
      )
    } catch {
      throw new WalletCallFundingError(
        WALLET_CALL_FUNDING_UNAVAILABLE,
        'The network data fees could not be verified. Nothing was signed or sent.'
      )
    }
  }

  private walletCallsReviewAuthorizationError(request: WalletCallsRequest): EVMError | undefined {
    try {
      const chainId = Number(BigInt(request.chainId))
      if (request.managedSweep) {
        return this.managedSweepOriginAuthorized(request.account, chainId, request.origin)
          ? undefined
          : { code: 4100, message: 'Managed sweep authorization is no longer valid' }
      }
      if (
        !this.walletCallOriginAuthorized(request.origin, request.account, request.chainId, 'wallet_sendCalls')
      ) {
        return { code: 4100, message: 'Wallet-call origin is no longer authorized' }
      }
      if (!this.walletCallChainAvailable(chainId)) {
        return { code: 5710, message: `Unsupported chain id: ${chainId}` }
      }
    } catch (_) {
      return { code: -32602, message: 'Invalid wallet-call chain id' }
    }
    return undefined
  }

  private requireWalletCallsReviewAuthorization(
    accountId: string,
    handlerId: string,
    request: WalletCallsRequest
  ) {
    const rejection = this.walletCallsReviewAuthorizationError(request)
    if (!rejection) return
    accounts.rejectRequestForAccount(accountId, handlerId, rejection)
    throw Object.assign(new Error(rejection.message), { code: rejection.code })
  }

  private async assertManagedSweepPreflight(
    request: WalletCallsRequest,
    available: string,
    maximumFee: string,
    l1Fees: readonly string[]
  ) {
    if (!request.managedSweep) return
    const chainId = Number(BigInt(request.chainId))
    try {
      const balances = await Promise.all(
        request.managedSweep.tokens.map(({ address }) =>
          this.walletCallsPendingTokenBalance(chainId, address, request.account)
        )
      )
      const actual = createSweepEvidence(
        {
          version: '1',
          account: request.managedSweep.account,
          chainId: request.managedSweep.chainId,
          recipient: request.managedSweep.recipient,
          tokens: request.managedSweep.tokens.map(({ address }) => address),
          includeNative: request.managedSweep.native.selected
        },
        balances,
        available,
        maximumFee,
        l1Fees
      )
      if (JSON.stringify(actual) !== JSON.stringify(request.managedSweep)) {
        throw new Error('Sweep evidence changed')
      }
    } catch {
      throw new WalletCallFundingError(
        WALLET_CALL_FUNDING_UNAVAILABLE,
        'Sweep balances or maximum-safe value changed. Review a fresh sweep quote; nothing was signed or sent.'
      )
    }
  }

  private async revalidateManagedSweepCall(
    request: WalletCallsRequest,
    transaction: Readonly<TransactionData>,
    index: number
  ) {
    const evidence = request.managedSweep
    if (!evidence) return
    const chainId = Number(BigInt(request.chainId))
    if (!this.managedSweepOriginAuthorized(request.account, chainId, request.origin)) {
      throw new ManagedSweepError('managed-sweep-changed', 'Managed sweep authorization changed')
    }
    if (request.preparation.status !== 'succeeded') {
      throw new ManagedSweepError('managed-sweep-changed', 'Managed sweep preparation is unavailable')
    }
    const remainingCalls = evidence.calls.slice(index)
    if (remainingCalls.length === 0) {
      throw new ManagedSweepError('managed-sweep-changed', 'Managed sweep suffix changed before signing')
    }

    const [pendingNonce, available, tokenBalance] = await Promise.all([
      this.walletCallsRpcQuantity(chainId, 'eth_getTransactionCount', request.account),
      this.walletCallsRpcQuantity(chainId, 'eth_getBalance', request.account),
      evidence.tokens[index]
        ? this.walletCallsPendingTokenBalance(chainId, evidence.tokens[index].address, request.account)
        : Promise.resolve(undefined)
    ])
    const preparation = await prepareWalletCallBatch(
      {
        account: request.account,
        chainId: request.chainId,
        pendingNonce,
        calls: remainingCalls
      },
      {
        fillTransaction: (intent) =>
          new Promise((resolve, reject) => {
            this.fillTransaction({ ...intent }, (error, metadata) => {
              if (error) reject(error)
              else if (!metadata) reject(new Error('Sweep transaction preparation returned no metadata'))
              else resolve(metadata)
            })
          })
      }
    )
    const remainingTransactions = preparation.calls.map(({ transaction }) => transaction)
    const l1Fees = await this.walletCallsL1Fees(chainId, remainingTransactions)
    assertManagedSweepCallEvidence({
      evidence,
      index,
      transaction,
      pendingNonce,
      pendingNativeBalance: available,
      ...(tokenBalance === undefined ? {} : { pendingTokenBalance: tokenBalance }),
      reviewedPreparation: request.preparation,
      freshPreparation: preparation,
      freshL1Fees: l1Fees
    })

    const currentPrepared = remainingTransactions[0]
    if (!currentPrepared) throw new ManagedSweepError('managed-sweep-changed', 'Sweep call is unavailable')
    const simulation = await simulateWalletCalls([{ ...currentPrepared }], {
      send: (payload, callback, targetChain) => this.connection.send(payload, callback, targetChain)
    })
    assertManagedSweepSimulationSucceeded(simulation, 1, evidence.tokens[index] ? 1 : 0)
  }

  private async inspectWalletCallsPreflight(request: WalletCallsRequest) {
    const chainId = Number(parseRpcQuantity(request.chainId))
    if (!Number.isSafeInteger(chainId) || chainId <= 0 || request.preparation.status !== 'succeeded') {
      throw new WalletCallFundingError(
        WALLET_CALL_FUNDING_UNAVAILABLE,
        'The wallet-call funding requirement could not be verified. Nothing was signed or sent.'
      )
    }
    const pendingNonce = await this.walletCallsRpcQuantity(
      chainId,
      'eth_getTransactionCount',
      request.account
    )
    const preparation = await prepareWalletCallBatch(
      {
        account: request.account,
        chainId: request.chainId,
        pendingNonce,
        calls: request.calls,
        ...(request.adjustment ? { adjustment: request.adjustment } : {})
      },
      {
        fillTransaction: (transaction) =>
          new Promise((resolve, reject) => {
            this.fillTransaction({ ...transaction }, (error, metadata) => {
              if (error) reject(error)
              else if (!metadata) reject(new Error('Transaction preparation returned no metadata'))
              else resolve(metadata)
            })
          })
      }
    ).catch((error) => {
      if (isWalletCallFundingError(error)) throw error
      throw new WalletCallFundingError(
        WALLET_CALL_FUNDING_UNAVAILABLE,
        'Fresh wallet-call nonce and fee evidence could not be prepared. Nothing was signed or sent.'
      )
    })
    const transactions = preparation.calls.map((call) => call.transaction)
    if (transactions.length !== request.calls.length || transactions.length === 0) {
      throw new WalletCallFundingError(
        WALLET_CALL_FUNDING_UNAVAILABLE,
        'The prepared wallet-call batch could not be verified. Nothing was signed or sent.'
      )
    }

    const [available, l1Fees, simulation] = await Promise.all([
      this.walletCallsRpcQuantity(chainId, 'eth_getBalance', request.account),
      this.walletCallsL1Fees(chainId, transactions),
      simulateWalletCalls(
        transactions.map((transaction) => ({ ...transaction })),
        {
          send: (payload, callback, targetChain) => this.connection.send(payload, callback, targetChain)
        }
      )
    ]).catch((error) => {
      if (isWalletCallFundingError(error)) throw error
      throw new WalletCallFundingError(
        WALLET_CALL_FUNDING_UNAVAILABLE,
        'Fresh wallet-call balance and execution evidence could not be verified. Nothing was signed or sent.'
      )
    })

    const senderEvidence = simulation.accountCodeEvidence?.sender
    const targetEvidence = simulation.accountCodeEvidence?.targets || []
    const evidenceUnavailable =
      !senderEvidence ||
      senderEvidence.status === 'unavailable' ||
      (senderEvidence.status === 'delegated' && senderEvidence.delegateCodeStatus === 'unavailable') ||
      targetEvidence.some(
        (target) =>
          target.status === 'unavailable' ||
          (target.status === 'delegated' && target.delegateCodeStatus === 'unavailable')
      )
    if (evidenceUnavailable) {
      throw new WalletCallFundingError(
        WALLET_CALL_FUNDING_UNAVAILABLE,
        'Fresh wallet-call account-code evidence was unavailable. Nothing was signed or sent.'
      )
    }
    if (senderEvidence.status === 'delegated' || simulation.delegation?.status === 'delegated') {
      throw new Error('Wallet-call batches from delegated sending accounts are not supported.')
    }
    const execution = snapshotPreparedWalletCallExecutionInput({
      id: request.batchId,
      origin: request.origin,
      account: request.account,
      chainId: request.chainId,
      calls: request.calls,
      preparation,
      ...(request.managedSweep ? { managedSweep: request.managedSweep } : {})
    })
    const simulationSnapshot = JSON.stringify(simulation)
    const claimEvidence: Readonly<WalletCallsClaimEvidence> = Object.freeze({
      execution,
      simulation: simulationSnapshot
    })
    const reviewChanged =
      JSON.stringify(request.preparation) !== JSON.stringify({ status: 'succeeded', ...preparation }) ||
      JSON.stringify(request.simulation) !== simulationSnapshot

    const funding = walletCallFundingEvidence(transactions, available, l1Fees)
    await this.assertManagedSweepPreflight(request, available, funding.maximumFee, l1Fees)

    return Object.freeze({
      preparation,
      simulation,
      funding,
      claimEvidence,
      reviewChanged
    })
  }

  async approveWalletCallsRequest(accountId: string, handlerId: string, simulationAcknowledged = false) {
    try {
      const request = accounts.getRequestForAccount<WalletCallsRequest>(accountId, handlerId)
      if (request.type !== 'walletCalls') throw new Error('Wallet-call request is no longer available')

      this.requireWalletCallsReviewAuthorization(accountId, handlerId, request)

      this.prepareDappGuardrailReview(request)
      if (request.approvals.some((approval) => !approval.approved)) {
        throw new Error('Wallet-call request approvals are incomplete')
      }

      accounts.refreshRequestAddressSafety(accountId, handlerId)

      const preflight = await this.withPreparationDeadline(
        this.inspectWalletCallsPreflight(request),
        new WalletCallFundingError(WALLET_CALL_FUNDING_UNAVAILABLE, 'Batch check unavailable. Try again.'),
        45_000
      )

      const currentRequest = accounts.getRequestForAccount<WalletCallsRequest>(accountId, handlerId)
      if (currentRequest !== request) throw new Error('Wallet-call request changed during preflight')
      this.requireWalletCallsReviewAuthorization(accountId, handlerId, currentRequest)
      this.assertDappGuardrailReview(currentRequest)

      if (preflight.reviewChanged) {
        accounts.applyWalletCallsPreflightEvidence(
          accountId,
          handlerId,
          preflight.preparation,
          preflight.simulation
        )
      }
      if (preflight.funding.missing !== '0x0') {
        throw new WalletCallFundingError(
          WALLET_CALL_FUNDING_ERROR,
          'The selected account cannot cover this wallet-call batch and its maximum fees. Nothing was signed or sent.',
          preflight.funding
        )
      }
      if (preflight.reviewChanged) {
        throw new Error(
          'Wallet-call nonce, fees, or simulation evidence changed. Review the refreshed batch before submitting.'
        )
      }
      if (preflight.simulation.status !== 'succeeded' && !simulationAcknowledged) {
        throw new Error('Fresh wallet-call simulation requires explicit acknowledgement')
      }

      return this.createWalletCallLifecycle().approve(
        accountId,
        handlerId,
        preflight.claimEvidence,
        simulationAcknowledged
      )
    } catch (error) {
      if (isWalletCallFundingError(error)) {
        try {
          const request = accounts.getRequestForAccount<WalletCallsRequest>(accountId, handlerId)
          if (request.managedSweep) {
            accounts.retainWalletCallsFundingFailure(accountId, handlerId, {
              code: 'managed-sweep-changed',
              message: 'Sweep evidence changed. Create and review a fresh Sweep; nothing was signed or sent.'
            })
          } else {
            accounts.retainWalletCallsFundingFailure(accountId, handlerId, error)
          }
        } catch (retentionError) {
          log.warn('Wallet-call preflight failure could not be closed or retained', retentionError)
        }
      }
      throw error
    }
  }

  async retryWalletCallsRequest(accountId: string, handlerId: string) {
    const request = accounts.getRequestForAccount<WalletCallsRequest>(accountId, handlerId)
    if (
      request.type !== 'walletCalls' ||
      request.status !== 'error' ||
      !request.recoverableError ||
      request.locked
    ) {
      throw new Error('Wallet-call request is not available for another funding check')
    }
    if (request.managedSweep) {
      throw new Error('Sweep evidence cannot be retried; create and review a fresh sweep quote')
    }

    this.requireWalletCallsReviewAuthorization(accountId, handlerId, request)
    try {
      const preflight = await this.inspectWalletCallsPreflight(request)
      const currentRequest = accounts.getRequestForAccount<WalletCallsRequest>(accountId, handlerId)
      if (currentRequest !== request) throw new Error('Wallet-call request changed during funding recheck')
      this.requireWalletCallsReviewAuthorization(accountId, handlerId, currentRequest)
      accounts.applyWalletCallsPreflightEvidence(
        accountId,
        handlerId,
        preflight.preparation,
        preflight.simulation
      )
      if (preflight.funding.missing !== '0x0') {
        throw new WalletCallFundingError(
          WALLET_CALL_FUNDING_ERROR,
          'The selected account cannot cover this wallet-call batch and its maximum fees. Nothing was signed or sent.',
          preflight.funding
        )
      }
      return true
    } catch (error) {
      if (!isWalletCallFundingError(error)) throw error
      const currentRequest = accounts.getRequestForAccount<WalletCallsRequest>(accountId, handlerId)
      if (currentRequest !== request) throw new Error('Wallet-call request changed during funding recheck')
      this.requireWalletCallsReviewAuthorization(accountId, handlerId, currentRequest)
      accounts.retainWalletCallsFundingFailure(accountId, handlerId, error)
      return true
    }
  }

  declineWalletCallsRequest(accountId: string, handlerId: string) {
    const request = accounts.getRequestForAccount<WalletCallsRequest>(accountId, handlerId)
    if (request.type !== 'walletCalls' || !request.res) {
      throw new Error('Wallet-call request is no longer available')
    }
    if (!accounts.declineRequest(handlerId, accountId)) return false

    request.responsePending = false
    request.res({
      id: request.payload.id,
      jsonrpc: request.payload.jsonrpc,
      error: { code: 4001, message: 'User rejected the wallet-call request' }
    })
    return true
  }

  getWalletCallsStatus(payload: RPCRequestPayload, res: RPCRequestCallback) {
    try {
      const id = parseCallsStatus(payload.params)
      const access = getOriginAccess(payload)
      if (!access || !hasOriginCapability(payload, { method: payload.method })) {
        throw { code: 4100, message: 'Origin is not authorized for wallet-call status' }
      }
      const batch = walletCallBatchLedger.get(payload._origin, access.address, id)
      if (!hasOriginCapability(payload, { method: payload.method, chainId: batch.chainId })) {
        throw { code: 4100, message: 'Origin is not authorized for wallet-call status' }
      }
      const result = walletCallBatchLedger.getStatus(payload._origin, access.address, id)
      return res({ id: payload.id, jsonrpc: payload.jsonrpc, result })
    } catch (error) {
      return resError(error as EVMError, payload, res)
    }
  }

  showWalletCallsStatus(payload: RPCRequestPayload, res: RPCRequestCallback) {
    try {
      const id = parseShowCallsStatus(payload.params)
      const access = getOriginAccess(payload)
      if (!access || !hasOriginCapability(payload, { method: payload.method })) {
        throw { code: 4100, message: 'Origin is not authorized for wallet-call status' }
      }
      const batch = walletCallBatchLedger.get(payload._origin, access.address, id)
      if (!hasOriginCapability(payload, { method: payload.method, chainId: batch.chainId })) {
        throw { code: 4100, message: 'Origin is not authorized for wallet-call status' }
      }
      const status = walletCallBatchLedger.getStatus(payload._origin, access.address, id)
      showWalletCallStatus({
        account: access.address,
        originName: access.origin,
        status,
        callCount: batch.callCount,
        submittedCount: batch.transactions.filter((transaction) => transaction.state === 'submitted').length
      })
      return res({ id: payload.id, jsonrpc: payload.jsonrpc, result: null })
    } catch (error) {
      return resError(error as EVMError, payload, res)
    }
  }

  getWalletCallCapabilities(payload: RPCRequestPayload, res: RPCRequestCallback) {
    try {
      const request = parseGetCapabilities(payload.params)
      const access = getOriginAccess(payload)
      if (!access || request.address.toLowerCase() !== access.address.toLowerCase()) {
        throw { code: 4100, message: 'Account is not authorized for wallet-call capabilities' }
      }

      const requestedChains =
        request.chainIds ||
        Object.keys(this.connection.connections?.ethereum || {})
          .map(Number)
          .filter((id) => Number.isSafeInteger(id) && id > 0)
          .map((id) => intToHex(id))
      const result = [...new Set(requestedChains)]
        .map((chainId) => ({ chainId, numericId: Number(BigInt(chainId)) }))
        .filter(({ chainId }) =>
          hasOriginCapability(payload, { method: payload.method, chainId, account: request.address })
        )
        .filter(({ numericId }) => this.walletCallChainAvailable(numericId))
        .sort((left, right) => left.numericId - right.numericId)
        .reduce<Record<string, { atomic: { status: 'unsupported' }; assetDiscovery: { supported: true } }>>(
          (capabilities, { numericId }) => {
            capabilities[intToHex(numericId)] = {
              atomic: { status: 'unsupported' },
              assetDiscovery: { supported: true }
            }
            return capabilities
          },
          {}
        )

      return res({ id: payload.id, jsonrpc: payload.jsonrpc, result })
    } catch (error) {
      return resError(error as EVMError, payload, res)
    }
  }

  private walletCallOriginAuthorized(originId: string, accountId: string, chainId: string, method: string) {
    return hasOriginCapability({ _origin: originId, method } as RPCRequestPayload, {
      originId,
      account: accountId,
      chainId,
      method
    })
  }

  private walletCallChainAvailable(chainId: number) {
    if (!Number.isSafeInteger(chainId) || chainId <= 0) return false
    const network = store('main.networks.ethereum', chainId)
    const connection = this.connection.connections?.ethereum?.[chainId]
    const activeConnection = connection?.active || connection?.primary || connection?.secondary
    return Boolean(network && network.on !== false && connection?.chainConfig && activeConnection?.connected)
  }

  private managedSendOriginAuthorized(account: string, chainId: number, requestOrigin?: string) {
    const originId = originIdForName(FRAME_SEND_ORIGIN)
    const origin = store('main.origins', originId)
    const currentAccount = accounts.current()
    return Boolean(
      origin &&
      requestOrigin === originId &&
      origin.name === FRAME_SEND_ORIGIN &&
      origin.provenance === 'managed' &&
      !origin.sourceId &&
      currentAccount &&
      currentAccount.id.toLowerCase() === account.toLowerCase() &&
      !isWatchOnlyAccountType(currentAccount.lastSignerType) &&
      origin.chain?.type === 'ethereum' &&
      origin.chain.id === chainId
    )
  }

  private managedSweepOriginAuthorized(account: string, chainId: number, requestOrigin?: string) {
    return (
      this.managedSendOriginAuthorized(account, chainId, requestOrigin) &&
      this.walletCallChainAvailable(chainId)
    )
  }

  private managedDeploymentOriginAuthorized(account: string, chainId: number, requestOrigin?: string) {
    const originId = originIdForName(WREN_DEPLOY_ORIGIN)
    const origin = store('main.origins', originId)
    const currentAccount = accounts.current()
    return Boolean(
      origin &&
      requestOrigin === originId &&
      origin.name === WREN_DEPLOY_ORIGIN &&
      origin.provenance === 'managed' &&
      !origin.sourceId &&
      currentAccount &&
      currentAccount.id.toLowerCase() === account.toLowerCase() &&
      !isWatchOnlyAccountType(currentAccount.lastSignerType) &&
      origin.chain?.type === 'ethereum' &&
      origin.chain.id === chainId &&
      this.walletCallChainAvailable(chainId)
    )
  }

  private ensureManagedSweepOrigin(account: string, chainId: number) {
    const originId = originIdForName(FRAME_SEND_ORIGIN)
    const existing = store('main.origins', originId)
    if (existing) {
      if (existing.name !== FRAME_SEND_ORIGIN || existing.provenance !== 'managed' || existing.sourceId) {
        throw new ManagedSweepError('managed-sweep-unavailable', 'Wren Send origin is not trusted')
      }
      requireStoreAction('addOriginRequest')(originId)
      if (existing.chain?.type !== 'ethereum' || existing.chain?.id !== chainId) {
        requireStoreAction('switchOriginChain')(originId, chainId, 'ethereum')
      }
    } else {
      requireStoreAction('initOrigin')(originId, {
        chain: { type: 'ethereum', id: chainId },
        name: FRAME_SEND_ORIGIN,
        provenance: 'managed',
        sessionOnly: false
      })
    }
    if (!this.managedSweepOriginAuthorized(account, chainId, originId)) {
      throw new ManagedSweepError('managed-sweep-unavailable', 'Managed sweep authorization failed')
    }
    return originId
  }

  private managedSweepBuildDependencies() {
    return {
      getPendingNativeBalance: (account: string, chainId: string) =>
        this.walletCallsRpcQuantity(Number(BigInt(chainId)), 'eth_getBalance', account),
      getPendingTokenBalance: (token: string, account: string, chainId: string) =>
        this.walletCallsPendingTokenBalance(Number(BigInt(chainId)), token, account),
      getPendingNonce: (account: string, chainId: string) =>
        this.walletCallsRpcQuantity(Number(BigInt(chainId)), 'eth_getTransactionCount', account),
      prepare: (input: {
        account: string
        chainId: string
        pendingNonce: string
        calls: readonly import('./walletCalls').WalletCall[]
      }) =>
        prepareWalletCallBatch(input, {
          fillTransaction: (transaction) =>
            new Promise((resolve, reject) => {
              this.fillTransaction({ ...transaction }, (error, metadata) => {
                if (error) reject(error)
                else if (!metadata) reject(new Error('Sweep transaction preparation returned no metadata'))
                else resolve(metadata)
              })
            })
        }),
      l1Fees: (chainId: number, transactions: readonly TransactionData[]) =>
        this.walletCallsL1Fees(chainId, transactions),
      simulate: (transactions: readonly TransactionData[]) =>
        simulateWalletCalls(
          transactions.map((transaction) => ({ ...transaction })),
          { send: (payload, callback, targetChain) => this.connection.send(payload, callback, targetChain) }
        )
    }
  }

  async quoteSweep(draft: SweepDraft): Promise<ManagedSweepPublicQuote> {
    const selection = snapshotSweepSelection(draft)
    const currentAccount = accounts.current()
    if (!currentAccount || currentAccount.id.toLowerCase() !== selection.account) {
      throw new ManagedSweepError('managed-sweep-unavailable', 'Sweep account is not currently selected')
    }
    if (isWatchOnlyAccountType(currentAccount.lastSignerType)) {
      throw new ManagedSweepError('managed-sweep-unavailable', 'Watch-only accounts cannot sign a Sweep')
    }
    const chainId = Number(BigInt(selection.chainId))
    if (!this.walletCallChainAvailable(chainId)) {
      throw new ManagedSweepError('managed-sweep-unavailable', 'Sweep chain is unavailable')
    }
    const built = await buildManagedSweepQuote(draft, this.managedSweepBuildDependencies())
    return publicManagedSweepQuote(this.managedSweepQuotes.put(built))
  }

  async queueSweep(input: {
    quoteId: string
    account: string
    chainId: number
    recipient: string
  }): Promise<{ handlerId: string }> {
    const identity = snapshotSweepSelection({
      account: input?.account,
      chainId: input?.chainId,
      recipient: input?.recipient,
      tokens: [],
      includeNative: true
    })
    const expected = this.managedSweepQuotes.take(input?.quoteId, identity)
    const currentAccount = accounts.current()
    if (
      !currentAccount ||
      currentAccount.id.toLowerCase() !== expected.evidence.account ||
      isWatchOnlyAccountType(currentAccount.lastSignerType)
    ) {
      throw new ManagedSweepError(
        'managed-sweep-changed',
        'Sweep account or signer changed; review a fresh quote'
      )
    }
    const draft: SweepDraft = {
      account: expected.evidence.account,
      chainId: Number(BigInt(expected.evidence.chainId)),
      recipient: expected.evidence.recipient,
      tokens: expected.evidence.tokens.map(({ address }) => address),
      includeNative: expected.evidence.native.selected
    }
    const actual = await buildManagedSweepQuote(draft, this.managedSweepBuildDependencies())
    assertManagedSweepQuoteStable(expected, actual)

    const origin = this.ensureManagedSweepOrigin(actual.evidence.account, draft.chainId)
    const handlerId = uuid()
    const payload = {
      id: Date.now(),
      jsonrpc: '2.0',
      method: 'wallet_sendCalls',
      _origin: origin,
      params: [
        {
          version: '2.0.0',
          from: actual.evidence.account,
          chainId: actual.evidence.chainId,
          atomicRequired: false,
          calls: actual.evidence.calls
        }
      ]
    } as JSONRPCRequestPayload
    this.createWalletCallLifecycle().admit(
      {
        handlerId,
        origin,
        account: actual.evidence.account,
        payload,
        managedSweep: actual.evidence
      },
      () => {}
    )
    return Object.freeze({ handlerId })
  }

  async estimateGas(rawTx: Pick<TransactionData, 'chainId' | 'data' | 'from' | 'nonce' | 'to' | 'value'>) {
    const { from, to, value, data, nonce } = rawTx
    const txParams = { from, to, value, data, nonce }

    const payload: JSONRPCRequestPayload = {
      method: 'eth_estimateGas',
      params: [txParams],
      jsonrpc: '2.0',
      id: 1
    }

    const targetChain: Chain = {
      type: 'ethereum',
      id: parseInt(rawTx.chainId, 16)
    }

    return new Promise<string>((resolve, reject) => {
      this.connection.send(
        payload,
        (response) => {
          if (response.error) {
            log.warn(`error estimating gas for tx to ${txParams.to}: ${response.error}`)
            return reject(response.error)
          }

          const estimatedLimit = parseRpcQuantity(response.result)
          if (estimatedLimit === undefined) {
            return reject(new Error('Invalid gas estimate response'))
          }
          const paddedLimit = (estimatedLimit * 3n + 1n) / 2n

          log.verbose(
            `gas estimate for tx to ${txParams.to}: ${estimatedLimit}, using ${paddedLimit} as gas limit`
          )
          return resolve(addHexPrefix(paddedLimit.toString(16)))
        },
        targetChain
      )
    })
  }

  getNonce(rawTx: TransactionData, res: RPCRequestCallback) {
    const targetChain: Chain = {
      type: 'ethereum',
      id: parseInt(rawTx.chainId, 16)
    }

    this.sendPreSignRpc(
      { id: 1, jsonrpc: '2.0', method: 'eth_getTransactionCount', params: [rawTx.from, 'pending'] },
      res,
      targetChain
    )
  }

  async fillTransaction(newTx: RPC.SendTransaction.TxParams, cb: Callback<TransactionMetadata>) {
    if (!newTx) {
      return cb(new Error('No transaction data'))
    }

    const connection = this.connection.connections['ethereum'][parseInt(newTx.chainId, 16)]
    const activeConnection = connection?.active || connection?.primary || connection?.secondary
    const chainConnected = activeConnection?.connected

    if (!connection || !chainConnected) {
      return cb(new Error(`Chain ${newTx.chainId} not connected`))
    }

    try {
      const approvals: RequiredApproval[] = []
      const rawTx = getRawTx(newTx)
      const gas = gasFees(rawTx)
      const { chainConfig } = connection

      const estimateGasLimit = async () => {
        try {
          return await this.estimateGas(rawTx)
        } catch (error) {
          approvals.push({
            type: ApprovalType.GasLimitApproval,
            data: {
              message: (error as Error).message,
              gasLimit: '0x0'
            }
          })
          return '0x0'
        }
      }

      const suppliedGasLimit = rawTx.gasLimit
      const parsedGasLimit = parseRpcQuantity(suppliedGasLimit)
      const gasLimitPromise =
        suppliedGasLimit !== undefined && parsedGasLimit !== undefined && parsedGasLimit > 0n
          ? Promise.resolve(suppliedGasLimit)
          : estimateGasLimit()
      const [gasLimit, recipientType] = await Promise.all([
        gasLimitPromise,
        rawTx.to ? reveal.resolveEntityType(rawTx.to, parseInt(rawTx.chainId, 16)) : ''
      ])

      const tx = { ...rawTx, gasLimit, recipientType }

      try {
        const populatedTransaction = populateTransaction(tx, chainConfig, gas)
        const checkedTransaction = checkExistingNonceGas(populatedTransaction)

        log.verbose('Successfully populated transaction', {
          chainId: checkedTransaction.chainId,
          type: checkedTransaction.type || 'legacy'
        })

        cb(null, { tx: checkedTransaction, approvals })
      } catch (error) {
        return cb(error as Error)
      }
    } catch (e) {
      log.error('error creating transaction', e)
      cb(e as Error)
    }
  }

  sendTransaction(
    payload: RPC.SendTransaction.Request,
    res: RPCRequestCallback,
    targetChain: Chain,
    onQueued?: (handlerId: string) => void,
    trustedMetadata?: Pick<
      TransactionRequest,
      | 'replacement'
      | 'nativeMax'
      | 'recentRecipient'
      | 'deployment'
      | 'approvalRevocation'
      | 'yearnRequiresVaultData'
    >
  ) {
    try {
      const txParams = payload.params[0]
      if (!txParams) {
        return resError({ message: 'Transaction params are required', code: -32602 }, payload, res)
      }
      const payloadChain = payload.chainId
      const transactionType = (txParams as { type?: unknown } | undefined)?.type
      const parsedTransactionType =
        typeof transactionType === 'number' && Number.isSafeInteger(transactionType) && transactionType >= 0
          ? BigInt(transactionType)
          : parseRpcQuantity(transactionType)

      if (
        txParams &&
        (Object.prototype.hasOwnProperty.call(txParams, 'authorizationList') || parsedTransactionType === 4n)
      ) {
        return resError(
          {
            message: 'EIP-7702 authorization transactions are not supported',
            code: 4200
          },
          payload,
          res
        )
      }
      if (transactionType !== undefined && parsedTransactionType === undefined) {
        return resError(
          { message: 'Transaction type must be a canonical RPC quantity', code: -32602 },
          payload,
          res
        )
      }
      if (parsedTransactionType !== undefined && parsedTransactionType > 2n) {
        return resError(
          { message: `Transaction type ${transactionType} is not supported`, code: 4200 },
          payload,
          res
        )
      }
      const unsupportedParam = Object.keys(txParams).find((key) => !SUPPORTED_TRANSACTION_PARAMS.has(key))
      if (unsupportedParam) {
        return resError(
          { message: `Transaction parameter '${unsupportedParam}' is not supported`, code: -32602 },
          payload,
          res
        )
      }

      const normalizedTx = normalizeTransactionChainId(
        txParams,
        payloadChain ? parseInt(payloadChain, 16) : undefined
      )
      const tx = {
        ...normalizedTx,
        chainId: normalizedTx.chainId || payloadChain || addHexPrefix(targetChain.id.toString(16))
      }

      const currentAccount = accounts.current()

      log.verbose('sendTransaction', { chainId: tx.chainId, type: tx.type || 'legacy' })

      const from = tx.from || (currentAccount && currentAccount.id)

      if (!currentAccount || !from || !hasAddress(currentAccount, from)) {
        return resError('Transaction is not from currently selected account', payload, res)
      }
      const managedSendOriginAuthorized = this.managedSendOriginAuthorized(
        currentAccount.id,
        targetChain.id,
        payload._origin
      )
      const managedDeploymentOriginAuthorized = this.managedDeploymentOriginAuthorized(
        currentAccount.id,
        targetChain.id,
        payload._origin
      )
      if (payload._origin === originIdForName(FRAME_SEND_ORIGIN) && !managedSendOriginAuthorized) {
        return resError({ code: 4100, message: 'Managed Wren Send origin is not authorized' }, payload, res)
      }
      if (payload._origin === originIdForName(WREN_DEPLOY_ORIGIN) && !managedDeploymentOriginAuthorized) {
        return resError({ code: 4100, message: 'Managed Wren Deploy origin is not authorized' }, payload, res)
      }
      if (payload._origin === originIdForName(WREN_DEPLOY_ORIGIN) && !trustedMetadata?.deployment) {
        return resError('Managed Wren Deploy origin requires deployment evidence', payload, res)
      }
      if (
        trustedMetadata?.deployment &&
        (trustedMetadata.nativeMax ||
          trustedMetadata.recentRecipient ||
          (trustedMetadata.replacement && trustedMetadata.replacement.kind !== ReplacementType.Speed))
      ) {
        return resError(
          'Deployment metadata can only be combined with an exact speed-up replacement',
          payload,
          res
        )
      }
      if (trustedMetadata?.nativeMax && !managedSendOriginAuthorized) {
        return resError('Native Max metadata requires the exact managed Wren Send origin', payload, res)
      }
      if (trustedMetadata?.recentRecipient && !managedSendOriginAuthorized) {
        return resError('Recent recipient metadata requires the exact managed Wren Send origin', payload, res)
      }
      if (trustedMetadata?.deployment && !managedDeploymentOriginAuthorized) {
        return resError('Deployment metadata requires the exact managed Wren Deploy origin', payload, res)
      }
      const recentRecipientMetadata = trustedMetadata?.recentRecipient
        ? snapshotRecentRecipientMetadata(trustedMetadata.recentRecipient)
        : undefined
      let deploymentMetadata: DeploymentTrustedMetadata | undefined
      if (trustedMetadata?.deployment) {
        try {
          deploymentMetadata = snapshotDeploymentMetadata(trustedMetadata.deployment, tx)
        } catch {
          return resError('Deployment transaction does not match its prepared evidence', payload, res)
        }
      }

      this.fillTransaction({ ...tx, from }, (err, transactionMetadata) => {
        if (err) {
          resError(err, payload, res)
        } else {
          const txMetadata = transactionMetadata as TransactionMetadata
          const { feesUpdated, recipientType, ...data } = txMetadata.tx
          if (deploymentMetadata) {
            if (
              !this.managedDeploymentOriginAuthorized(
                (currentAccount as FrameAccount).id,
                targetChain.id,
                payload._origin
              )
            ) {
              return resError(
                { code: 4100, message: 'Managed Wren Deploy origin is no longer authorized' },
                payload,
                res
              )
            }
            try {
              deploymentMetadata = snapshotDeploymentMetadata(deploymentMetadata, data)
            } catch {
              return resError('Prepared deployment changed during transaction admission', payload, res)
            }
          }
          const approvalRevocation = trustedMetadata?.approvalRevocation
          if (
            approvalRevocation &&
            (payload._origin !== originIdForName(WREN_INTERNAL_ORIGIN) ||
              data.to?.toLowerCase() !== approvalRevocationTarget(approvalRevocation) ||
              data.data !== revokeScopedApprovalData(approvalRevocation) ||
              parseRpcQuantity(data.value) !== 0n)
          ) {
            const label = approvalRevocation.kind === 'permit2' ? 'Permit2' : 'NFT'
            return resError(`${label} revocation does not match the checked permission`, payload, res)
          }
          const handlerId = this.addRequestHandler(res)
          if (!handlerId) return

          const unclassifiedReq = {
            handlerId,
            type: 'transaction',
            data,
            payload,
            account: (currentAccount as FrameAccount).id,
            origin: payload._origin,
            approvals: [],
            feesUpdatedByUser: false,
            recipientType,
            recognizedActions: [],
            simulation: { status: 'pending' },
            ...(trustedMetadata?.replacement ? { replacement: trustedMetadata.replacement } : {}),
            ...(trustedMetadata?.nativeMax
              ? {
                  nativeMax: snapshotNativeMaxMetadata(trustedMetadata.nativeMax)
                }
              : {}),
            ...(recentRecipientMetadata ? { recentRecipient: recentRecipientMetadata } : {}),
            ...(deploymentMetadata ? { deployment: deploymentMetadata } : {}),
            ...(trustedMetadata?.yearnRequiresVaultData && { yearnRequiresVaultData: true }),
            ...(approvalRevocation && { approvalRevocation: Object.freeze({ ...approvalRevocation }) })
          } as Omit<TransactionRequest, 'classification'>

          const classification = classifyTransaction(unclassifiedReq)

          const req = {
            ...unclassifiedReq,
            classification
          }
          const requestResponder = inheritRequestSignal(res, (response: RPCResponsePayload) => {
            this.respondToRequest(handlerId, response)
          })

          try {
            this.prepareDappGuardrailReview(req)
            accounts.addRequestForAccount((currentAccount as FrameAccount).id, req, requestResponder)
          } catch (error) {
            return resError(error as Error, payload, (response) => this.respondToRequest(handlerId, response))
          }

          txMetadata.approvals.forEach((approval) => {
            currentAccount?.addRequiredApproval(req, approval.type, approval.data)
          })
          onQueued?.(handlerId)
        }
      })
    } catch (e) {
      resError((e as Error).message, payload, res)
    }
  }

  getTransactionByHash(payload: RPCRequestPayload, cb: RPCRequestCallback, targetChain: Chain) {
    const res = (response: RPCResponsePayload) => {
      if (isRecord(response.result) && !response.result['gasPrice'] && response.result['maxFeePerGas']) {
        return cb({
          ...response,
          result: { ...response.result, gasPrice: response.result['maxFeePerGas'] }
        })
      }

      cb(response)
    }

    this.connection.send(payload, res, targetChain)
  }

  _personalSign(payload: RPCRequestPayload, targetChain: Chain, res: RPCRequestCallback) {
    return this.sign(payload, 'personal_sign', targetChain, res)
  }

  sign(
    payload: RPCRequestPayload,
    method: MessageSigningMethod,
    targetChain: Chain,
    res: RPCRequestCallback
  ) {
    const currentAccount = accounts.current()

    if (!currentAccount) {
      return resError({ code: 4100, message: 'No account selected for message signing' }, payload, res)
    }

    let parsedRequest
    try {
      parsedRequest = parseMessageRequest(method, payload.params, {
        account: currentAccount.getSelectedAddress(),
        origin: getPayloadOrigin(payload)?.name || 'Unknown',
        requestChainId: targetChain.id
      })
    } catch (error) {
      return resError(error as EVMError, payload, res)
    }

    const normalizedPayload = { ...payload, params: parsedRequest.params }
    const handlerId = this.addRequestHandler(res)
    if (!handlerId) return

    const req: SignRequest = {
      handlerId,
      type: 'sign',
      payload: normalizedPayload,
      account: currentAccount.getSelectedAddress(),
      origin: payload._origin,
      data: {
        rawMessage: parsedRequest.rawMessage,
        decodedMessage: parsedRequest.decodedMessage,
        context: parsedRequest.context
      },
      approvals: []
    }

    const _res = inheritRequestSignal(res, (data: RPCResponsePayload) => {
      this.respondToRequest(req.handlerId, data)
    })

    try {
      this.prepareDappGuardrailReview(req)
      accounts.addRequest(req, _res)
    } catch (error) {
      resError(error as Error, normalizedPayload, _res)
    }
  }

  signTypedData(
    rawPayload: RPC.SignTypedData.Request,
    version: SignTypedDataVersion | undefined,
    targetChain: Chain,
    res: RPCRequestCallback,
    poolKeyRequest = false
  ) {
    // ensure param order is [address, data, ...] regardless of version
    if (!Array.isArray(rawPayload.params)) {
      return resError({ code: -32602, message: 'Invalid params: expected an array' }, rawPayload, res)
    }
    const rawParams = rawPayload.params
    const swapParams = isAddress(rawParams[1]) && !isAddress(rawParams[0])
    const address = swapParams ? rawParams[1] : rawParams[0]
    const rawTypedData = swapParams ? rawParams[0] : rawParams[1]
    if (typeof address !== 'string') {
      return resError({ code: -32602, message: 'Invalid params: invalid signing address' }, rawPayload, res)
    }
    const orderedParams: RPC.SignTypedData.Request['params'] = [address, rawTypedData, ...rawParams.slice(2)]

    const payload = {
      ...rawPayload,
      params: orderedParams
    }

    let [from = '', typedData, ...additionalParams] = payload.params

    if (typedData === undefined) {
      return resError({ code: -32602, message: 'Invalid params: missing typed data' }, payload, res)
    }
    if (!isAddress(from)) {
      return resError({ code: -32602, message: 'Invalid params: invalid signing address' }, payload, res)
    }

    // Compatibility: widely deployed clients send JSON-string typed data despite the object-shaped standard.
    if (typeof typedData === 'string') {
      try {
        typedData = JSON.parse(typedData) as LegacyTypedData | TypedData
        payload.params = [from, typedData, ...additionalParams]
      } catch (e) {
        return resError({ code: -32602, message: 'Invalid params: malformed typed data JSON' }, payload, res)
      }
    }

    let typedMessage: TypedMessage
    try {
      typedMessage = parseTypedMessage(typedData, version)
    } catch (error) {
      return resError(error as EVMError, payload, res)
    }
    version = typedMessage.version

    const poolKey = isPoolKeyPayload(from, typedMessage)
    if (poolKeyRequest !== poolKey || (poolKey && payload._origin !== privacyPoolsOriginId)) {
      return resError({ code: 4100, message: 'Unlock the shielded balance from Wren' }, payload, res)
    }

    const targetAccount = accounts.get(from.toLowerCase())

    if (!targetAccount) {
      return resError(`Unknown account: ${from}`, payload, res)
    }

    const currentAccount = accounts.current()
    if (!currentAccount || !hasAddress(currentAccount, targetAccount.id)) {
      return resError('Sign request is not from currently selected account', payload, res)
    }

    const signerType = getSignerType(targetAccount.lastSignerType)

    if (signerType) {
      const capabilities = getSignerCapabilities({ type: signerType })
      if (!capabilities.typedDataVersions.includes(version)) {
        const signerName = capitalize(signerType)
        const minimumVersion = signerType === SignerType.Lattice ? 'v3+' : 'v4+'
        return resError(`${signerName} only supports eth_signTypedData_${minimumVersion}`, payload, res)
      }
    }

    const type = sigParser.identify(typedMessage)
    if (type === 'signErc20Permit') {
      const { owner } = (typedMessage.data as EIP2612TypedData).message
      if (!isAddress(owner) || owner.toLowerCase() !== targetAccount.address.toLowerCase()) {
        return resError(
          { code: -32602, message: 'Invalid params: permit owner does not match signing address' },
          payload,
          res
        )
      }
    }

    const context = getTypedDataContext(typedMessage, targetChain.id)
    if (poolKey) {
      // The verified key payload is shared across Privacy Pools networks for recovery.
      context.privacyPoolsKey = true
      context.risks = context.risks.filter((risk) => risk !== 'domain-chain-missing')
    }
    if (context.eip3009 && context.eip3009.authorizer.toLowerCase() !== targetAccount.address.toLowerCase()) {
      return resError(
        { code: -32602, message: 'Invalid params: authorization owner does not match signing address' },
        payload,
        res
      )
    }

    const handlerId = this.addRequestHandler(res)
    if (!handlerId) return

    const req: SignTypedDataRequest = {
      handlerId,
      type: 'signTypedData',
      typedMessage,
      payload,
      account: targetAccount.address,
      origin: payload._origin,
      context,
      approvals: []
    }

    // The provider owns responder allocation; pure parsing and context live in signatures/typedData.
    const requestResponder = inheritRequestSignal(res, (data: RPCResponsePayload) => {
      this.respondToRequest(req.handlerId, data)
    })

    if (type === 'signErc20Permit') {
      const {
        message: { deadline, spender: spenderAddress, value, owner, nonce },
        domain: { verifyingContract: contractAddress, chainId }
      } = typedMessage.data as EIP2612TypedData

      const permitRequest: PermitSignatureRequest = {
        ...req,
        type: 'signErc20Permit',
        typedMessage: {
          data: typedMessage.data as EIP2612TypedData,
          version: SignTypedDataVersion.V4
        },
        permit: {
          deadline,
          value,
          owner,
          chainId,
          nonce,
          spender: {
            address: spenderAddress,
            ens: '',
            type: ''
          },
          verifyingContract: {
            address: contractAddress,
            ens: '',
            type: ''
          }
        },
        tokenData: {
          name: '',
          symbol: ''
        },
        approvals: []
      }

      try {
        this.prepareDappGuardrailReview(permitRequest)
        accounts.addRequest(permitRequest, requestResponder)
      } catch (error) {
        resError(error as Error, payload, requestResponder)
      }
    } else {
      try {
        this.prepareDappGuardrailReview(req)
        accounts.addRequest(req, requestResponder)
      } catch (error) {
        resError(error as Error, payload, requestResponder)
      }
    }
  }

  subscribe(payload: RPC.Subscribe.Request, res: RPCSuccessCallback) {
    log.debug('provider subscribe', { type: payload.params[0] })

    const subId = this.createSubscription(payload)

    res({ id: payload.id, jsonrpc: '2.0', result: subId })
  }

  private createSubscription(payload: RPC.Subscribe.Request) {
    const subId = addHexPrefix(crypto.randomBytes(16).toString('hex'))
    const subscriptionType = payload.params[0] as SubscriptionType

    this.subscriptions[subscriptionType] = this.subscriptions[subscriptionType] || []
    this.subscriptions[subscriptionType].push({ id: subId, originId: payload._origin })

    return subId
  }

  ifSubRemove(id: string) {
    return Object.keys(this.subscriptions).some((type) => {
      const subscriptionType = type as SubscriptionType
      const index = this.subscriptions[subscriptionType].findIndex((sub) => sub.id === id)

      return index > -1 && this.subscriptions[subscriptionType].splice(index, 1)
    })
  }

  clientVersion(payload: RPCRequestPayload, res: RPCSuccessCallback) {
    res({ id: payload.id, jsonrpc: '2.0', result: `Wren/v${packageFile.version}` })
  }

  private switchEthereumChain(payload: RPCRequestPayload, res: RPCRequestCallback) {
    try {
      const chainId = parseChainRequestId(payload.params)

      // Check if chain exists
      const targetChain = store('main.networks.ethereum', chainId)
      if (!targetChain) {
        const err: EVMError = { message: 'Chain does not exist', code: 4902 }
        return resError(err, payload, res)
      }
      if (targetChain.on === false) {
        const err: EVMError = { message: `Wren is not connected to chain ${chainId}`, code: 4901 }
        return resError(err, payload, res)
      }

      const originId = payload._origin
      const origin = getPayloadOrigin(payload)
      if (!origin) {
        return resError({ message: 'Unknown requesting origin', code: 4100 }, payload, res)
      }
      if (origin.chain.id === chainId) return res({ id: payload.id, jsonrpc: '2.0', result: null })

      let switchOriginChain: ReturnType<typeof requireStoreAction>
      try {
        switchOriginChain = requireStoreAction('switchOriginChain')
      } catch {
        return resError(
          { code: -32603, message: 'Store action switchOriginChain is unavailable' },
          payload,
          res
        )
      }

      accounts.rejectUnapprovedRequestsForOriginChain(originId, origin.chain.id)
      switchOriginChain(originId, chainId, origin.chain.type)
      return res({ id: payload.id, jsonrpc: '2.0', result: null })
    } catch (e) {
      return resError(e as EVMError, payload, res)
    }
  }

  approveSwitchChain(accountId: string, handlerId: string, cb: Callback<void>) {
    const currentAccount = accounts.current()
    let request: SwitchChainRequest | undefined
    try {
      const candidate = accounts.getActiveRequestForAccount(accountId, handlerId)
      if (candidate.type === 'switchChain') request = candidate as SwitchChainRequest
    } catch {
      request = undefined
    }

    if (
      !currentAccount ||
      currentAccount.id.toLowerCase() !== accountId.toLowerCase() ||
      !request ||
      request.account.toLowerCase() !== currentAccount.id.toLowerCase()
    ) {
      return cb(new Error('Chain-switch request is no longer available'))
    }

    const reject = (error: EVMError) => {
      currentAccount.rejectRequest(request as SwitchChainRequest, error)
      cb(Object.assign(new Error(error.message), { code: error.code }))
    }
    const principalState = {
      origins: store('main.origins') || {},
      extensionCredentials: store('main.extensionCredentials') || {},
      nativePeerCredentials: store('main.nativePeerCredentials') || {}
    }
    if (!isCurrentPreAccessSwitchOriginAuthorized(request, principalState)) {
      return reject({ code: 4100, message: 'Chain-switch origin is no longer authorized' })
    }

    const targetChain = store('main.networks', request.chain.type, request.chain.id)
    if (!targetChain) return reject({ code: 4902, message: 'Requested chain is no longer available' })
    if (targetChain.on === false) {
      return reject({ code: 4901, message: `Wren is not connected to chain ${request.chain.id}` })
    }

    const origin = storeApi.getOrigin(request.origin)
    if (!origin || origin.chain.id !== request.sourceChainId || origin.chain.type !== request.chain.type) {
      return reject({ code: 4901, message: 'Chain-switch request is stale' })
    }

    let switchOriginChain: ReturnType<typeof requireStoreAction>
    try {
      switchOriginChain = requireStoreAction('switchOriginChain')
    } catch {
      return reject({ code: -32603, message: 'Store action switchOriginChain is unavailable' })
    }

    accounts.rejectUnapprovedRequestsForOriginChain(request.origin, request.sourceChainId, request.handlerId)
    switchOriginChain(request.origin, request.chain.id, request.chain.type)
    currentAccount.resolveRequest(request, null)
    cb(null)
  }

  private addEthereumChain(payload: RPCRequestPayload, res: RPCRequestCallback) {
    try {
      const id = parseChainRequestId(payload.params)
      const type = 'ethereum'

      if (store('main.networks', type, id)) return this.switchEthereumChain(payload, res)

      const request = parseAddChainRequest(payload.params)
      const currentAccount = accounts.current()
      if (!currentAccount) {
        throw { code: 4100, message: 'No account selected to approve the add-chain request' }
      }
      const handlerId = uuid()

      accounts.addRequest(
        {
          handlerId,
          type: 'addChain',
          chain: {
            type,
            id: request.id,
            name: request.name,
            symbol: request.symbol,
            rpcUrls: request.rpcUrls.slice(0, 5),
            explorer: request.blockExplorerUrls[0] || '',
            nativeCurrencyName: request.nativeCurrencyName,
            nativeCurrencyDecimals: request.nativeCurrencyDecimals,
            icon: request.iconUrls[0] || '',
            nativeCurrencyIcon: '',
            isTestnet: false,
            primaryColor: 'accent2'
          },
          account: currentAccount.id,
          origin: payload._origin,
          payload
        } as AddChainRequest,
        res
      )
    } catch (error) {
      return resError(error as EVMError, payload, res)
    }
  }

  private async queueCustomTokenRequest(
    payload: RPCRequestPayload,
    accountId: Address,
    address: Address,
    chainId: number
  ) {
    try {
      const tokenData = await withTimeout(
        new Erc20Contract(address, chainId).getTokenData(),
        TOKEN_METADATA_TIMEOUT_MS
      )
      const token = customToken(address, chainId, tokenData)
      if (!token) {
        return log.warn('Could not verify suggested ERC-20 token metadata', { address, chainId })
      }

      this.queueAddTokenRequest(payload, accountId, token)
    } catch (error) {
      log.warn('Could not verify suggested ERC-20 token', { address, chainId, error })
    }
  }

  private queueAddTokenRequest(payload: RPCRequestPayload, accountId: Address, token: Token) {
    const { address, chainId } = token
    if (accounts.current()?.id !== accountId) {
      return log.info('Ignoring asset suggestion after selected account changed', { address, chainId })
    }

    const tokenExists = store('main.tokens.custom').some(
      (candidate: Token) =>
        candidate.chainId === chainId && candidate.address.toLowerCase() === address.toLowerCase()
    )
    if (tokenExists) return

    accounts.addRequest({
      handlerId: uuid(),
      type: 'addToken',
      token,
      account: accountId,
      origin: payload._origin,
      payload
    } as AddTokenRequest)
  }

  private async loadErc1046Token(address: Address, chainId: number) {
    const contract = new Erc20Contract(address, chainId)
    const tokenUri = await contract.getTokenUri()
    const [metadata, tokenData] = await Promise.all([
      resolveErc1046Metadata(tokenUri, tokenMetadataIpfs),
      contract.getTokenData()
    ])
    const token = customToken(address, chainId, reconcileErc1046TokenData(metadata, tokenData))
    if (!token) throw new Error('ERC-1046 token metadata cannot be displayed safely')
    return token
  }

  private async validateErc1046Suggestion(
    payload: RPCRequestPayload,
    cb: RPCRequestCallback,
    accountId: Address,
    address: Address,
    chainId: number,
    suggestionKey: string
  ) {
    let validation = this.pendingErc1046Suggestions.get(suggestionKey)
    const ownsValidation = !validation
    if (!validation) {
      validation = withTimeout(this.loadErc1046Token(address, chainId), TOKEN_METADATA_TIMEOUT_MS)
      this.pendingErc1046Suggestions.set(suggestionKey, validation)
    }

    let token: Token
    try {
      token = await validation
    } catch (error) {
      log.warn('Could not verify suggested ERC-1046 token', { address, chainId, error })
      if (ownsValidation && this.pendingErc1046Suggestions.get(suggestionKey) === validation) {
        this.pendingErc1046Suggestions.delete(suggestionKey)
      }
      resError(
        { code: -32602, message: 'Invalid params: ERC-1046 metadata could not be verified' },
        payload,
        cb
      )
      return
    }

    try {
      cb({ id: payload.id, jsonrpc: '2.0', result: true })
      if (ownsValidation) this.queueAddTokenRequest(payload, accountId, token)
    } catch (error) {
      log.error('Could not deliver validated ERC-1046 suggestion', { address, chainId, error })
    } finally {
      if (ownsValidation && this.pendingErc1046Suggestions.get(suggestionKey) === validation) {
        this.pendingErc1046Suggestions.delete(suggestionKey)
      }
    }
  }

  private addCustomToken(payload: RPCRequestPayload, cb: RPCRequestCallback, targetChain: Chain) {
    try {
      const request = parseWatchAssetRequest(payload.params, targetChain.id)
      const chain = store('main.networks.ethereum', request.chainId)
      const connection = this.connection.connections.ethereum[request.chainId]

      if (!chain?.on || !connection?.chainConfig) {
        return resError(
          { code: 4901, message: `Wren is not connected to chain ${request.chainId}` },
          payload,
          cb
        )
      }

      const currentAccount = accounts.current()
      if (!currentAccount) {
        return resError({ code: 4100, message: 'No account selected to review the asset' }, payload, cb)
      }

      const tokenExists = store('main.tokens.custom').some(
        (token: Token) =>
          token.chainId === request.chainId && token.address.toLowerCase() === request.address.toLowerCase()
      )

      const suggestionKey = `${currentAccount.id.toLowerCase()}:${
        request.chainId
      }:${request.address.toLowerCase()}`
      if (request.type === 'ERC1046') {
        void this.validateErc1046Suggestion(
          payload,
          cb,
          currentAccount.id,
          request.address,
          request.chainId,
          suggestionKey
        )
        return
      }

      cb({ id: payload.id, jsonrpc: '2.0', result: true })
      if (!tokenExists && !this.pendingAssetSuggestions.has(suggestionKey)) {
        this.pendingAssetSuggestions.add(suggestionKey)
        void this.queueCustomTokenRequest(
          payload,
          currentAccount.id,
          request.address,
          request.chainId
        ).finally(() => this.pendingAssetSuggestions.delete(suggestionKey))
      }
    } catch (error) {
      return resError(error as EVMError, payload, cb)
    }
  }

  private parseTargetChain(payload: RPCRequestPayload): Chain | undefined {
    if ('chainId' in payload) {
      const chainId = parseInt(payload.chainId || '', 16)
      const chainConnection = this.connection.connections.ethereum[chainId]

      return chainConnection?.chainConfig ? { type: 'ethereum', id: chainId } : undefined
    }

    return getPayloadOrigin(payload).chain
  }

  private getChains(payload: JSONRPCRequestPayload, res: RPCSuccessCallback) {
    res({ id: payload.id, jsonrpc: payload.jsonrpc, result: getActiveChains() })
  }

  private getPermissions(payload: RPCRequestPayload, res: RPCRequestCallback) {
    try {
      parseGetPermissions(payload.params)
    } catch (error) {
      return resError(error as EVMError, payload, res)
    }

    const access = getOriginAccess(payload)
    const result =
      access && hasOriginCapability(payload, { method: 'eth_accounts' })
        ? [grantedAccountPermission(access.permission)]
        : []
    res({ id: payload.id, jsonrpc: '2.0', result })
  }

  private async requestPermissions(payload: RPCRequestPayload, res: RPCRequestCallback) {
    let permissionRequest: ReturnType<typeof parseRequestPermissions>
    try {
      permissionRequest = parseRequestPermissions(payload.params)
    } catch (error) {
      return resError(error as EVMError, payload, res)
    }

    const initialAccess = getOriginAccess(payload)
    if (!initialAccess) {
      return resError({ code: 4100, message: 'No account is available to grant permission' }, payload, res)
    }

    const selectedAccount = accounts.get(initialAccess.address.toLowerCase())
    if (!selectedAccount) {
      return resError({ code: 4100, message: 'No account is available to grant permission' }, payload, res)
    }

    const capabilities = getSignerCapabilities({ type: selectedAccount.lastSignerType || '' })
    const unsupportedMethod = findUnsupportedRequiredMethod(permissionRequest.requiredMethods, capabilities)
    if (unsupportedMethod) {
      return resError(
        { code: 4200, message: `Selected account does not support required method: ${unsupportedMethod}` },
        payload,
        res
      )
    }

    let granted: boolean
    try {
      granted = await requestOriginAccess(payload, initialAccess.address, getRequestSignal(res))
    } catch (error) {
      return resError({ code: -32603, message: (error as Error).message }, payload, res)
    }

    if (!granted) {
      const currentAccess = getOriginAccess(payload)
      if (currentAccess?.address.toLowerCase() !== initialAccess.address.toLowerCase()) {
        return resError({ code: 4100, message: 'Account changed during permission request' }, payload, res)
      }

      return resError({ code: 4001, message: 'User rejected the permission request' }, payload, res)
    }

    res({ id: payload.id, jsonrpc: '2.0', result: [requestedAccountPermission()] })
  }

  private async requestAccounts(payload: RPCRequestPayload, res: RPCRequestCallback) {
    const initialAccess = getOriginAccess(payload)
    if (!initialAccess) {
      return resError({ code: 4100, message: 'No account is available to grant permission' }, payload, res)
    }

    let granted: boolean
    try {
      granted = await requestOriginAccess(payload, initialAccess.address, getRequestSignal(res))
    } catch (error) {
      return resError({ code: -32603, message: (error as Error).message }, payload, res)
    }

    if (!granted) {
      const currentAccess = getOriginAccess(payload)
      if (currentAccess?.address.toLowerCase() !== initialAccess.address.toLowerCase()) {
        return resError({ code: 4100, message: 'Account changed during permission request' }, payload, res)
      }
      return resError({ code: 4001, message: 'User rejected the account request' }, payload, res)
    }

    res({
      id: payload.id,
      jsonrpc: payload.jsonrpc,
      result: accounts.getSelectedAddresses().map((address) => address.toLowerCase())
    })
  }

  private getAssets(
    payload: RPC.GetAssets.Request,
    currentAccount: FrameAccount | null | undefined,
    cb: RPCCallback<RPC.GetAssets.Response>
  ) {
    const access = getOriginAccess(payload)
    if (!access || !hasOriginCapability(payload, { method: payload.method })) {
      return resError({ code: 4100, message: 'Origin is not authorized to read wallet assets' }, payload, cb)
    }
    if (!currentAccount) return resError('no account selected', payload, cb)

    try {
      const parsed = parseAssetsRequest(payload.params)
      if (
        parsed.mode === 'erc7811' &&
        (parsed.request.account !== currentAccount.id.toLowerCase() ||
          parsed.request.account !== access.address.toLowerCase())
      ) {
        return resError({ code: 4100, message: 'Asset account is not authorized' }, payload, cb)
      }

      const { nativeCurrency, erc20 } = loadAssets(currentAccount.id)
      const visibleOnGrantedChain = (asset: RPC.GetAssets.Balance) =>
        hasOriginCapability(payload, {
          account: currentAccount.id,
          chainId: asset.chainId,
          method: payload.method
        })
      const { id, jsonrpc } = payload

      const visible = {
        nativeCurrency: nativeCurrency.filter(visibleOnGrantedChain),
        erc20: erc20.filter(visibleOnGrantedChain)
      }
      if (parsed.mode === 'legacy') return cb({ id, jsonrpc, result: visible })

      return cb({
        id,
        jsonrpc,
        result: formatErc7811Assets(visible, parsed.request, (chainId) =>
          hasOriginCapability(payload, {
            account: currentAccount.id,
            chainId,
            method: payload.method
          })
        )
      })
    } catch (e) {
      const error = e as EVMError
      return resError({ message: error.message, code: error.code ?? 5901 }, payload, cb)
    }
  }

  sendAsync(payload: RPCRequestPayload, cb: Callback<RPCResponsePayload>) {
    this.send(payload, (res) => {
      if (res.error) {
        const errMessage = res.error.message || `sendAsync error did not have message`
        cb(new Error(errMessage))
      } else {
        cb(null, res)
      }
    })
  }

  send(requestPayload: RPCRequestPayload, res: RPCRequestCallback = () => {}) {
    if (isLegacyRequestEnvelope(requestPayload.method)) {
      return resError(
        {
          code: 4200,
          message: `${requestPayload.method} is no longer supported. Send the inner EIP-1193 method directly and use a top-level hexadecimal chainId.`
        },
        requestPayload,
        res
      )
    }

    const payload = requestPayload

    const method = payload.method || ''
    const params = Array.isArray(payload.params) ? payload.params : []

    // method handlers that are not chain-specific can go here, before parsing the target chain
    const subscriptionId = params[0]
    if (
      method === 'eth_unsubscribe' &&
      typeof subscriptionId === 'string' &&
      this.ifSubRemove(subscriptionId)
    )
      return res({ id: payload.id, jsonrpc: '2.0', result: true }) // Subscription was ours
    if (method === 'wallet_getPermissions') return this.getPermissions(payload, res)
    if (method === 'wallet_requestPermissions') return this.requestPermissions(payload, res)
    if (method === 'wallet_addEthereumChain') return this.addEthereumChain(payload, res)
    if (method === 'wallet_switchEthereumChain') return this.switchEthereumChain(payload, res)
    if (method === 'wallet_sendCalls') return this.sendWalletCalls(payload, res)
    if (method === 'wallet_getCallsStatus') return this.getWalletCallsStatus(payload, res)
    if (method === 'wallet_showCallsStatus') return this.showWalletCallsStatus(payload, res)
    if (method === 'wallet_getCapabilities') return this.getWalletCallCapabilities(payload, res)
    if (method === 'wallet_getAssets')
      return this.getAssets(
        payload as RPC.GetAssets.Request,
        accounts.current(),
        res as RPCCallback<RPC.GetAssets.Response>
      )

    const targetChain = this.parseTargetChain(payload)

    if (!targetChain) {
      log.warn('received request with unknown chain', { method, chainId: payload.chainId })
      return resError({ message: `unknown chain: ${payload.chainId}`, code: 4901 }, payload, res)
    }

    function getAccounts(payload: RPCRequestPayload, res: RPCRequestCallback) {
      const authorized = hasOriginCapability(payload, { method: 'eth_accounts' })
      res({
        id: payload.id,
        jsonrpc: payload.jsonrpc,
        result: authorized ? accounts.getSelectedAddresses().map((a) => a.toLowerCase()) : []
      })
    }

    function getCoinbase(payload: RPCRequestPayload, res: RPCRequestCallback) {
      const authorized = hasOriginCapability(payload, { method: 'eth_coinbase' })
      const selected = authorized ? accounts.getSelectedAddresses()[0] : undefined
      res({ id: payload.id, jsonrpc: payload.jsonrpc, result: selected?.toLowerCase() || null })
    }

    if (method === 'eth_coinbase') return getCoinbase(payload, res)
    if (method === 'eth_accounts') return getAccounts(payload, res)
    if (method === 'eth_requestAccounts') return this.requestAccounts(payload, res)
    if (method === 'eth_sendTransaction')
      return this.sendTransaction(payload as RPC.SendTransaction.Request, res, targetChain)
    if (method === 'eth_getTransactionByHash') return this.getTransactionByHash(payload, res, targetChain)
    if (method === 'personal_ecRecover') return ecRecover(payload, res)
    if (method === 'web3_clientVersion') return this.clientVersion(payload, res)
    const subscriptionType = params[0]
    if (
      method === 'eth_subscribe' &&
      typeof subscriptionType === 'string' &&
      subscriptionType in this.subscriptions
    ) {
      return this.subscribe(payload as RPC.Subscribe.Request, res)
    }

    if (method === 'personal_sign') return this._personalSign(payload, targetChain, res)
    if (method === 'eth_sign') return this.sign(payload, 'eth_sign', targetChain, res)

    if (
      ['eth_signTypedData', 'eth_signTypedData_v1', 'eth_signTypedData_v3', 'eth_signTypedData_v4'].includes(
        method
      )
    ) {
      const underscoreIndex = method.lastIndexOf('_')
      const version = (
        underscoreIndex > 3 ? method.substring(underscoreIndex + 1).toUpperCase() : undefined
      ) as SignTypedDataVersion
      return this.signTypedData(payload as RPC.SignTypedData.Request, version, targetChain, res)
    }

    if (method === 'wallet_watchAsset') return this.addCustomToken(payload, res, targetChain)
    if (method === 'wallet_getEthereumChains') return this.getChains(payload, res)
    // Connection dependent methods need to pass targetChain
    if (method === 'net_version') return this.getNetVersion(payload, res, targetChain)
    if (method === 'eth_chainId') return this.getChainId(payload, res, targetChain)

    const unsupportedRawFamily = unsupportedRawTransactionFamily(payload)
    if (unsupportedRawFamily) {
      return resError({ message: `Wren does not support ${unsupportedRawFamily}`, code: 4200 }, payload, res)
    }

    if (isUnsafeRpcForwardingMethod(method)) {
      return resError({ message: `Wren does not support ${method}`, code: 4200 }, payload, res)
    }

    // remove custom data
    const { _origin, chainId, ...rpcPayload } = payload

    // Pass everything else to our connection
    this.connection.send(rpcPayload, res, targetChain)
  }

  override emit(type: string | symbol, ...args: unknown[]) {
    return super.emit(type, ...args)
  }
}

const provider = new Provider()

store.observer(ChainsObserver(provider), 'provider:chains')
store.observer(OriginChainObserver(provider), 'provider:origins')
store.observer(AssetsObserver(provider), 'provider:assets')

export default provider
