import log from 'electron-log'

log.transports.console.format = '[scanWorker] {h}:{i}:{s}.{ms} {text}'
log.transports.console.level = process.env['LOG_WORKER'] ? 'debug' : 'info'
log.transports.file.level = ['development', 'test'].includes(process.env['NODE_ENV'] || 'development')
  ? false
  : 'verbose'

import { supportsChain as chainSupportsScan } from '../../multicall'
import balancesLoader, { BalanceLoader } from './scan'
import TokenLoader from '../inventory/tokens'
import { toTokenId } from '../../../resources/domain/balance'
import {
  BALANCE_RPC_MAX_IN_FLIGHT,
  BALANCE_RPC_MAX_QUEUED,
  BALANCE_RPC_QUEUE_TIMEOUT_MS,
  BALANCE_RPC_TIMEOUT_MS,
  BALANCE_RPC_RESPONSE_GRACE_MS,
  BalanceRpcRequest,
  BalanceRpcResponse,
  BalanceScanCommand,
  BalancesWorkerEvent,
  parseBalancesWorkerCommand,
  parseBalancesWorkerEvent
} from './protocol'
import { isYearnSystemToken } from '../../yearn/catalog'

import type { Token } from '../../store/state'
import type EthereumProvider from 'ethereum-provider'

let balances: BalanceLoader

const tokenLoader = new TokenLoader()

type QueuedRpcRequest = Omit<BalanceRpcRequest, 'id' | 'type'> & {
  resolve: (result: string) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

interface PendingRpcRequest {
  resolve: (result: string) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

class BalanceRpcError extends Error {
  readonly code: number

  constructor(code: number, message: string) {
    super(message)
    this.code = code
  }
}

class ParentRpcProvider {
  private nextRequestId = 0
  private queueTimeouts = 0
  private readonly pending = new Map<number, PendingRpcRequest>()
  private readonly queued: QueuedRpcRequest[] = []

  request<T>(payload: { method: string; params?: readonly unknown[]; chainId?: string }): Promise<T> {
    return new Promise<string>((resolve, reject) => {
      if (this.queued.length >= BALANCE_RPC_MAX_QUEUED) {
        reject(new BalanceRpcError(-32005, 'Balance RPC queue is full'))
        return
      }

      const chainId = parseCanonicalChainId(payload.chainId)
      const candidate = parseBalancesWorkerEvent({
        type: 'rpcRequest',
        id: 1,
        chainId,
        method: payload.method,
        params: payload.params
      })

      if (!candidate || candidate.type !== 'rpcRequest') {
        reject(new BalanceRpcError(-32602, 'Unsupported balance RPC request'))
        return
      }

      const queued = {
        chainId: candidate.chainId,
        method: candidate.method,
        params: candidate.params,
        resolve,
        reject,
        timer: setTimeout(() => {
          const index = this.queued.indexOf(queued)
          if (index < 0) return
          this.queued.splice(index, 1)
          this.recordQueueTimeout()
          reject(new BalanceRpcError(-32002, 'Balance RPC queue timed out'))
        }, BALANCE_RPC_QUEUE_TIMEOUT_MS)
      } as QueuedRpcRequest
      this.queued.push(queued)
      this.drainQueue()
    }) as Promise<T>
  }

  private recordQueueTimeout() {
    if (this.queueTimeouts++ > 0) return
    // A burst of expiring queued reads produces one diagnostic.
    setImmediate(() => {
      sendToMainProcess({ type: 'rpc-queue-timeouts', count: this.queueTimeouts })
      this.queueTimeouts = 0
    })
  }

  handleResponse(response: BalanceRpcResponse) {
    const request = this.pending.get(response.id)
    if (!request) {
      log.debug(`discarded late balance RPC response ${response.id}`)
      return
    }

    clearTimeout(request.timer)
    this.pending.delete(response.id)

    if ('result' in response) request.resolve(response.result)
    else request.reject(new BalanceRpcError(response.error.code, response.error.message))

    this.drainQueue()
  }

  close(error = new BalanceRpcError(4900, 'Balance RPC channel closed')) {
    this.pending.forEach((request) => {
      clearTimeout(request.timer)
      request.reject(error)
    })
    this.pending.clear()
    this.queued.splice(0).forEach((request) => {
      clearTimeout(request.timer)
      request.reject(error)
    })
  }

  private drainQueue() {
    while (this.pending.size < BALANCE_RPC_MAX_IN_FLIGHT) {
      const queued = this.queued.shift()
      if (!queued) return
      clearTimeout(queued.timer)

      const id = this.allocateRequestId()
      const request = parseBalancesWorkerEvent({
        type: 'rpcRequest',
        id,
        chainId: queued.chainId,
        method: queued.method,
        params: queued.params
      })

      if (!request || request.type !== 'rpcRequest') {
        queued.reject(new BalanceRpcError(-32602, 'Unsupported balance RPC request'))
        continue
      }

      // The parent owns the RPC deadline. This watchdog also allows time for
      // its timeout response to cross a busy IPC channel.
      const startedAt = performance.now()
      const timer = setTimeout(() => {
        const pending = this.pending.get(id)
        if (!pending) return
        this.pending.delete(id)
        sendToMainProcess({
          type: 'rpc-worker-timeout',
          id,
          elapsedMs: Math.round(performance.now() - startedAt)
        })
        pending.reject(new BalanceRpcError(-32002, 'Balance RPC request timed out'))
        this.drainQueue()
      }, BALANCE_RPC_TIMEOUT_MS + BALANCE_RPC_RESPONSE_GRACE_MS)

      this.pending.set(id, { resolve: queued.resolve, reject: queued.reject, timer })

      if (sendToMainProcess(request) === undefined) {
        clearTimeout(timer)
        this.pending.delete(id)
        queued.reject(new BalanceRpcError(4900, 'Balance RPC channel is unavailable'))
      }
    }
  }

  private allocateRequestId() {
    do {
      this.nextRequestId = (this.nextRequestId % Number.MAX_SAFE_INTEGER) + 1
    } while (this.pending.has(this.nextRequestId))
    return this.nextRequestId
  }
}

const rpcProvider = new ParentRpcProvider()

function parseCanonicalChainId(value: string | undefined) {
  if (!value || value.length > 15 || !/^0x[1-9a-f][0-9a-f]*$/.test(value)) return Number.NaN
  const parsed = BigInt(value)
  if (parsed > BigInt(Number.MAX_SAFE_INTEGER)) return Number.NaN
  return Number(parsed)
}

async function start() {
  await tokenLoader.start()
  balances = balancesLoader(rpcProvider as unknown as EthereumProvider)

  sendToMainProcess({ type: 'ready' })
}

function sendToMainProcess(data: BalancesWorkerEvent) {
  if (process.send && process.connected) {
    try {
      return process.send(data)
    } catch {
      log.error('could not send to main process')
      return undefined
    }
  }

  log.error(`cannot send to main process! connected: ${process.connected}`)

  return undefined
}

async function updateBlacklist(address: Address, chains: number[]) {
  try {
    const blacklistTokens = tokenLoader.getBlacklist(chains)
    sendToMainProcess({ type: 'tokenBlacklist', address, tokens: blacklistTokens })
  } catch {
    log.error('error updating token blacklist')
  }
}

interface TokenRead {
  requested: Map<string, Token>
  pending: Map<string, Token>
}

const tokenReadsInFlight = new Map<string, TokenRead>()

function sameTokenMetadata(left: Token, right: Token) {
  return (
    left.decimals === right.decimals &&
    left.name === right.name &&
    left.symbol === right.symbol &&
    (left.logoURI || '') === (right.logoURI || '')
  )
}

async function loadTokenBalances(
  address: Address,
  tokens: Token[],
  kind: 'discovery' | 'tracked',
  onChainSettled: () => void
) {
  const byChain = new Map<number, Token[]>()
  for (const token of tokens) {
    const chainTokens = byChain.get(token.chainId) || []
    chainTokens.push(token)
    byChain.set(token.chainId, chainTokens)
  }
  if (!byChain.size) sendToMainProcess({ type: 'tokenBalances', address, balances: [] })

  await Promise.all(
    [...byChain].map(async ([chainId, chainTokens]) => {
      const key = `${kind}:${address.toLowerCase()}:${chainId}`
      const active = tokenReadsInFlight.get(key)
      if (active) {
        if (kind === 'tracked') {
          for (const token of chainTokens) {
            const tokenId = toTokenId(token)
            const requested = active.requested.get(tokenId)
            if (requested && sameTokenMetadata(requested, token)) active.pending.delete(tokenId)
            else active.pending.set(tokenId, token)
          }
        }
        return
      }
      const read: TokenRead = { requested: new Map(), pending: new Map() }
      tokenReadsInFlight.set(key, read)
      try {
        let targets = chainTokens
        while (targets.length) {
          if (kind === 'tracked') {
            for (const token of targets) read.requested.set(toTokenId(token), token)
          }
          const loaded = await balances.getTokenBalances(address, targets, kind)
          const tokenBalances = loaded.filter((balance) =>
            kind === 'discovery' ? BigInt(balance.balance) > 0n : !read.pending.has(toTokenId(balance))
          )
          sendToMainProcess({ type: 'tokenBalances', address, balances: tokenBalances })
          targets = [...read.pending.values()]
          read.pending.clear()
        }
      } finally {
        tokenReadsInFlight.delete(key)
        onChainSettled()
      }
    })
  )
}

function tokenBalanceScan(
  address: Address,
  tokensToOmit: Token[],
  chains: number[],
  onChainSettled: () => void
) {
  // Only chains with multicall can scan the full catalog without individual contract requests.
  const omitSet = new Set(tokensToOmit.map(toTokenId))
  const eligibleChains = chains.filter((chainId) => chainSupportsScan(chainId, 'discovery'))
  const tokenList = tokenLoader.getTokens(eligibleChains)
  const tokens = tokenList.filter((token) => !omitSet.has(toTokenId(token)))

  return loadTokenBalances(address, tokens, 'discovery', onChainSettled)
}

function fetchTokenBalances(address: Address, tokens: Token[], onChainSettled: () => void) {
  const blacklistSet = new Set(tokenLoader.getBlacklist().map(toTokenId))
  const filteredTokens = tokens.filter(
    (token) => isYearnSystemToken(token) || !blacklistSet.has(toTokenId(token))
  )
  return loadTokenBalances(address, filteredTokens, 'tracked', onChainSettled)
}

async function chainBalanceScan(address: string, chains: { chainId: number; decimals: number }[]) {
  const chainBalances = await balances.getCurrencyBalances(address, chains)
  sendToMainProcess({ type: 'chainBalances', balances: chainBalances, address })
}

let nextScanId = 0

async function runScan(command: BalanceScanCommand, scan: (onChainSettled: () => void) => Promise<void>) {
  nextScanId = (nextScanId % Number.MAX_SAFE_INTEGER) + 1
  const scanId = nextScanId
  const startedAt = performance.now()
  const progress = (stage: 'started' | 'chain-settled' | 'finished' | 'failed') =>
    sendToMainProcess({
      type: 'scan-progress',
      command,
      scanId,
      stage,
      elapsedMs: Math.round(performance.now() - startedAt)
    })
  progress('started')
  try {
    await scan(() => progress('chain-settled'))
    progress('finished')
  } catch {
    progress('failed')
    log.error(`balance scan failed: ${command}`)
  }
}

process.once('disconnect', () => {
  rpcProvider.close()
  process.exit(0)
})

process.on('message', (value: unknown) => {
  const message = parseBalancesWorkerCommand(value)
  if (!message) {
    log.warn('received malformed balance worker command')
    return
  }

  switch (message.command) {
    case 'heartbeat':
      sendToMainProcess({ type: 'heartbeat' })
      break
    case 'rpcResponse':
      rpcProvider.handleResponse(message.args[0])
      break
    case 'updateChainBalance':
      void runScan(message.command, () => chainBalanceScan(...message.args))
      break
    case 'fetchTokenBalances':
      void runScan(message.command, (settled) => fetchTokenBalances(...message.args, settled))
      break
    case 'tokenBalanceScan': {
      const [address, tokensToOmit, chains] = message.args
      void updateBlacklist(address, chains)
      void runScan(message.command, (settled) => tokenBalanceScan(address, tokensToOmit, chains, settled))
      break
    }
  }
})

void start().catch(() => {
  log.error('could not start balances worker')
  process.exit(1)
})
