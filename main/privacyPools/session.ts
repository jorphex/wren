import {
  APP_IDENTIFIER,
  ASPClient,
  ASPRegistryInteractor,
  AUTH_TYPE_DIRECT_KEY,
  AddressSchema,
  CryptoService,
  DEFAULT_CIRCUIT_MANIFEST,
  DEFAULT_REVOCABLE_KEY_GAP_LIMIT,
  EvmPoolSession,
  HttpASPDataProvider,
  IpfsCircuitArtifacts,
  MerkleService,
  PoolSessionBuilder,
  PoseidonHashService,
  RelayerInteractor,
  ViemRPCInteractor,
  createEvmKeystoreInteractor,
  type Address,
  type DeriveFromSignatureConfig,
  type Hex,
  type IHTTPClient,
  type IWalletInteractor,
  type EventSnapshot
} from '@0xbow/privacy-pools-v2-sdk'
import {
  createPublicClient,
  custom,
  parseAbi,
  type PublicClient,
  type TransactionReceipt,
  type WaitForTransactionReceiptParameters
} from 'viem'
import { toBeHex } from 'ethers'
import type { PrivacyPoolChain, PrivacyPoolReceipt } from '../../resources/domain/privacyPools'
import { MAX_UINT256, parseRpcQuantity, toRpcQuantity } from '../../resources/domain/transaction/quantity'
import { observeCanonicalReceiptBlock } from '../operationLifecycle/reconciler'
import { createCircuitCache } from './artifactCache'
import { privacyPoolsAppIdentifier } from './key'
import { createPoolProver } from './prover'
import {
  aspUrl,
  circuitGateways,
  deploymentBlock,
  nativeRelayer,
  poolContracts,
  relayerUrl,
  yieldDeployments
} from './deployments'

const reads = new Set([
  'eth_blockNumber',
  'eth_call',
  'eth_chainId',
  'eth_getBalance',
  'eth_getBlockByHash',
  'eth_getBlockByNumber',
  'eth_getCode',
  'eth_getLogs',
  'eth_getTransactionByHash',
  'eth_getTransactionReceipt'
])
const artifactOrigins = new Set(circuitGateways.map((gateway) => new URL(gateway).origin))
const responseLimit = 96 * 1024 * 1024
const stateRoots = parseAbi([
  'function currentRootIndex() view returns (uint32)',
  'function roots(uint256 index) view returns (uint256)'
])
const keystoreRoots = parseAbi(['function currentRoot() view returns (uint256)'])

interface PoolSessionOptions {
  chainId: PrivacyPoolChain
  owner: Address
  profileDirectory: string
  derivation: Omit<DeriveFromSignatureConfig, 'revocableKeyIndex'>
  signal: AbortSignal
  servicesSignal: () => AbortSignal
  rpc: (method: string, params: unknown[]) => Promise<unknown>
  sendTransaction: IWalletInteractor['sendTransaction']
  beforeRelay: () => Promise<void>
  recordHash: (hash: Hex) => Promise<void>
}

async function readBody(response: Response) {
  if (!response.body || Number(response.headers.get('content-length')) > responseLimit) {
    throw new Error('Privacy Pools returned an invalid response')
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return Buffer.concat(chunks, size)
      size += value.length
      if (size > responseLimit) throw new Error('Privacy Pools response is too large')
      chunks.push(value)
    }
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

function createPoolHttpClient(options: PoolSessionOptions): IHTTPClient {
  const relayPath = `/v1/relay/evm/${options.chainId}/withdrawal`
  const quotePath = `/v1/quote/evm/${options.chainId}/receive`
  const statsPath = `/${options.chainId}/public/asset-statistics/all`
  const read = async (address: string, binary: boolean, method: 'GET' | 'POST', body?: unknown) => {
    const url = new URL(address)
    const artifact = binary && artifactOrigins.has(url.origin) && /^\/ipfs\/[A-Za-z0-9]+$/.test(url.pathname)
    if (!artifact && (binary || (url.origin !== aspUrl && url.origin !== relayerUrl))) {
      throw new Error('Unknown Privacy Pools service')
    }
    const relay = method === 'POST' && url.origin === relayerUrl && url.pathname === relayPath
    if (method === 'POST' && !relay && (url.origin !== relayerUrl || url.pathname !== quotePath)) {
      throw new Error('Unsupported Privacy Pools request')
    }
    const signal = AbortSignal.any([
      options.signal,
      AbortSignal.timeout(artifact ? 90_000 : url.pathname === statsPath ? 2500 : 25_000),
      options.servicesSignal()
    ])
    signal.throwIfAborted()
    if (relay) await options.beforeRelay()
    signal.throwIfAborted()
    const response = await fetch(url, {
      signal,
      method,
      redirect: 'error',
      ...(method === 'POST'
        ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : {})
    })
    if (!response.ok) throw new Error(`Privacy Pools service returned HTTP ${response.status}`)
    const bytes = await readBody(response)
    if (binary) return bytes
    const value: unknown = JSON.parse(bytes.toString('utf8'))
    if (
      relay &&
      typeof value === 'object' &&
      value &&
      'txHash' in value &&
      typeof value.txHash === 'string'
    ) {
      if (/^0x[\da-f]{64}$/i.test(value.txHash)) await options.recordHash(value.txHash as Hex)
    }
    return value
  }
  return {
    get: async <T>(url: string) => (await read(url, false, 'GET')) as T,
    post: async <T>(url: string, body: unknown) => (await read(url, false, 'POST', body)) as T,
    getBinary: async (url) => (await read(url, true, 'GET')) as Uint8Array
  }
}

async function verifiedLeafSeeds(
  chainId: PrivacyPoolChain,
  client: PublicClient,
  provider: HttpASPDataProvider,
  merkle: MerkleService
) {
  try {
    const snapshot = await provider.getEventSnapshot()
    const toBlock = BigInt(snapshot.snapshotBlockNumber)
    if (
      BigInt(snapshot.chainId) !== BigInt(chainId) ||
      toBlock < deploymentBlock[chainId] ||
      toBlock > (await client.getBlockNumber())
    )
      return {}

    function leavesFrom(rows: EventSnapshot['leaves']) {
      const leaves: Hex[] = []
      for (const row of rows) {
        if (row.leafIndex === null || row.leaf === null) throw new Error('Incomplete pool leaf snapshot')
        const index = Number(BigInt(row.leafIndex))
        if (!Number.isSafeInteger(index) || index < 0 || index >= rows.length)
          throw new Error('Invalid pool leaf index')
        leaves[index] = row.leaf
      }
      if (Object.keys(leaves).length !== leaves.length) throw new Error('Incomplete pool leaf snapshot')
      return leaves
    }
    const state = leavesFrom(snapshot.leaves)
    const keys = leavesFrom(snapshot.keystoreLeaves)
    const pool = { address: poolContracts.poolAddress, abi: stateRoots, blockNumber: toBlock }
    const [stateRoot, keystoreRoot, snapshotState, snapshotKeys] = await Promise.all([
      client
        .readContract({ ...pool, functionName: 'currentRootIndex' })
        .then((index) => client.readContract({ ...pool, functionName: 'roots', args: [BigInt(index)] })),
      client.readContract({
        address: poolContracts.keystoreAddress,
        abi: keystoreRoots,
        functionName: 'currentRoot',
        blockNumber: toBlock
      }),
      merkle.computeRoot(state),
      merkle.computeRoot(keys)
    ])
    return {
      ...(stateRoot === BigInt(snapshotState) ? { stateLeafCacheSeed: { leaves: state, toBlock } } : {}),
      ...(keystoreRoot === BigInt(snapshotKeys) ? { keystoreLeafCacheSeed: { leaves: keys, toBlock } } : {})
    }
  } catch {
    return {}
  }
}

export async function createPoolSession(options: PoolSessionOptions) {
  const { chainId, owner, derivation, signal } = options
  if (APP_IDENTIFIER !== privacyPoolsAppIdentifier) throw new Error('Privacy Pools key derivation changed')
  const client = createPublicClient({
    cacheTime: 0,
    transport: custom(
      {
        async request({ method, params }) {
          signal.throwIfAborted()
          if (!reads.has(method) || (params !== undefined && !Array.isArray(params))) {
            throw new Error('Unsupported Privacy Pools RPC request')
          }
          return options.rpc(method, params ? [...params] : [])
        }
      },
      { retryCount: 0 }
    )
  })
  if ((await client.getChainId()) !== chainId) throw new Error('Privacy Pools RPC is on a different network')
  // The SDK keeps the block number and logs. Preserve receipt evidence needed by Wren's footer.
  let lastReceipt:
    | (Pick<
        TransactionReceipt,
        'transactionHash' | 'blockNumber' | 'blockHash' | 'gasUsed' | 'effectiveGasPrice'
      > & {
        l1Fee: unknown
      })
    | undefined
  const sdkClient = client.extend((base) => ({
    async waitForTransactionReceipt(params: WaitForTransactionReceiptParameters) {
      const receipt = await base.waitForTransactionReceipt(params)
      const { transactionHash, blockNumber, blockHash, gasUsed, effectiveGasPrice } = receipt
      lastReceipt = {
        transactionHash,
        blockNumber,
        blockHash,
        gasUsed,
        effectiveGasPrice,
        l1Fee: 'l1Fee' in receipt ? receipt.l1Fee : undefined
      }
      return receipt
    }
  }))
  const receiptDetails = async (txHash: Hex, block: Hex): Promise<PrivacyPoolReceipt | undefined> => {
    const blockNumber = parseRpcQuantity(block)
    if (blockNumber === undefined) return
    const receipt: PrivacyPoolReceipt = { blockNumber: toRpcQuantity(blockNumber) }
    if (
      lastReceipt?.transactionHash.toLowerCase() !== txHash.toLowerCase() ||
      lastReceipt.blockNumber !== blockNumber
    ) {
      return receipt
    }
    const { blockHash, gasUsed, effectiveGasPrice } = lastReceipt
    for (const [field, value] of [
      ['gasUsed', gasUsed],
      ['effectiveGasPrice', effectiveGasPrice]
    ] as const) {
      if (typeof value === 'bigint' && value >= 0n && value <= MAX_UINT256) {
        receipt[field] = toRpcQuantity(value)
      }
    }
    const l1Fee = parseRpcQuantity(lastReceipt.l1Fee)
    if (l1Fee !== undefined) receipt.l1Fee = toRpcQuantity(l1Fee)
    if (!/^0x[\da-f]{64}$/i.test(blockHash)) return receipt
    const canonical = await observeCanonicalReceiptBlock(options.rpc, {
      blockNumber: receipt.blockNumber,
      blockHash: blockHash.toLowerCase()
    }).catch(() => undefined)
    if (canonical?.reorged) throw new Error('Payout receipt block was replaced')
    if (canonical && canonical.confirmations <= BigInt(Number.MAX_SAFE_INTEGER)) {
      receipt.confirmations = Number(canonical.confirmations)
    }
    return receipt
  }
  const rpc = new ViemRPCInteractor({
    publicClient: sdkClient,
    minFromBlock: BigInt(deploymentBlock[chainId])
  })
  const httpClient = createPoolHttpClient(options)
  const asp = new HttpASPDataProvider({
    aspUrl,
    chainId,
    entrypointAddress: poolContracts.entrypointAddress,
    httpClient
  })
  const artifacts = new IpfsCircuitArtifacts(
    { ipfsGatewayUrls: circuitGateways, circuitManifest: DEFAULT_CIRCUIT_MANIFEST, httpClient },
    { cacheStore: createCircuitCache(options.profileDirectory) }
  )
  const relayer = new RelayerInteractor({
    relayers: [nativeRelayer(chainId)],
    httpClient,
    addressSchema: AddressSchema
  })
  const hash = await PoseidonHashService.create()
  const crypto = new CryptoService()
  const merkle = new MerkleService({ hashService: hash })
  const aspClient = new ASPClient({
    providers: [asp],
    merkleService: merkle,
    aspRegistryInteractor: new ASPRegistryInteractor({
      rpcInteractor: rpc,
      contractAddress: poolContracts.aspRegistryAddress
    })
  })
  const seeds = await verifiedLeafSeeds(chainId, client, asp, merkle)
  const keystore = createEvmKeystoreInteractor(
    {
      rpcInteractor: rpc,
      contractAddress: poolContracts.keystoreAddress,
      deploymentBlock: BigInt(deploymentBlock[chainId])
    },
    seeds.keystoreLeafCacheSeed ? { seed: seeds.keystoreLeafCacheSeed } : undefined
  )
  const nullifyingKeyHash = await keystore.getNullifyingKeyHash(owner)
  const derive = (revocableKeyIndex: Hex) => ({
    ...crypto.deriveKeysFromSignature({ ...derivation, revocableKeyIndex }),
    revocableKeyIndex
  })
  let keys = derive('0x0')
  if (BigInt(nullifyingKeyHash) !== 0n) {
    if (BigInt(hash.hash([keys.privateNullifyingKey])) !== BigInt(nullifyingKeyHash)) {
      throw new Error('Privacy Pools keystore does not match this wallet')
    }
    // The verified tree identifies the current key without an archive-wide scan of auth events.
    const leaves = await keystore.getKeystoreLeaves()
    if (!(await keystore.isKnownRoot(await merkle.computeRoot(leaves))))
      throw new Error('Unverified Privacy Pools keystore')
    const known = new Set(leaves.map(BigInt))
    const matches = (candidate: typeof keys) => {
      const digest = hash.hash([AUTH_TYPE_DIRECT_KEY, candidate.privateRevocableKey])
      return known.has(BigInt(hash.hash([owner, nullifyingKeyHash, digest])))
    }
    for (let index = 1; !matches(keys) && index < DEFAULT_REVOCABLE_KEY_GAP_LIMIT; index++) {
      keys = derive(toBeHex(index) as Hex)
    }
    if (!matches(keys)) throw new Error('Privacy Pools authorizer does not match this wallet')
  }
  const keystoreSeed = keystore.exportLeafCache()
  const wallet: IWalletInteractor = {
    getAccounts: async () => [owner],
    getChainId: async () => chainId,
    sendTransaction: options.sendTransaction,
    signTypedData: async () => {
      throw new Error('Privacy Pools uses Wren to approve signatures')
    }
  }
  const session = await PoolSessionBuilder.fromConfig({
    chainId,
    ownerAddress: owner,
    // The builder requires a URL even when the configured RPC interactor is supplied.
    rpcUrl: 'http://127.0.0.1',
    deployment: poolContracts,
    deploymentBlock: toBeHex(deploymentBlock[chainId]) as Hex,
    ...seeds,
    ...(keystoreSeed ? { keystoreLeafCacheSeed: keystoreSeed } : {}),
    protocolKeys: keys
  })
    .withRpcInteractor(rpc)
    .withWalletInteractor(wallet)
    .withHttpClient(httpClient)
    .withAspDataProvider(asp)
    .withAspClient(aspClient)
    .withCircuitArtifacts(artifacts)
    .withRelayerInteractor(relayer)
    .withHashService(hash)
    .withMerkleService(merkle)
    .withCryptoService(crypto)
    .withGroth16Prover(createPoolProver(signal))
    .withYieldDeployments(yieldDeployments(chainId))
    .create()
  if (!(session instanceof EvmPoolSession)) throw new Error('Expected an EVM Privacy Pools session')
  signal.throwIfAborted()
  return { session, keys, rpc, relayer, hash, aspClient, artifacts, client, httpClient, receiptDetails }
}

export type PoolSession = Awaited<ReturnType<typeof createPoolSession>>
