import BigNumber from 'bignumber.js'
import { toBeHex, toNumber } from 'ethers'
import { erc20Interface } from '../../resources/contracts'
import type { TokenBalance } from '../externalData/balances/scan'
import type { Token } from '../store/state'
import { topicFor } from './evidence'

export interface ObservedTokenCandidate {
  account: string
  token: string
}

export interface ActivityTokenDiscoveryDependencies {
  rpc: (chainId: number, method: string, params: readonly unknown[]) => Promise<unknown>
  active: () => boolean
  isAccountTracked: (account: string) => boolean
  isTrackedToken: (chainId: number, account: string, token: string) => boolean
  isExcludedToken: (chainId: number, token: string) => boolean
  catalogToken?: (chainId: number, token: string) => Token | undefined
  retainTokenBalance: (account: string, balance: TokenBalance) => void
}

type DiscoveryJob = {
  chainId: number
  account: string
  token: string
}

const MAX_CONCURRENT = 2
const MAX_QUEUED = 32
const MAX_CHECKED = 500
const CHECK_COOLDOWN_MS = 5 * 60 * 1000
const MAX_DECIMALS = 36
const MAX_SYMBOL_LENGTH = 32
const MAX_NAME_LENGTH = 64
function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function sanitizeText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > maxLength || hasControlChar(trimmed)) return ''
  return trimmed
}

export function createActivityTokenDiscovery(deps: ActivityTokenDiscoveryDependencies) {
  const queue: DiscoveryJob[] = []
  const queuedKeys = new Set<string>()
  const checkedAt = new Map<string, number>()
  let activeCount = 0

  const jobKey = (chainId: number, account: string, token: string) => `${chainId}:${account}:${token}`

  const isRecentlyChecked = (key: string) => {
    const timestamp = checkedAt.get(key)
    if (timestamp === undefined) return false
    if (Date.now() - timestamp < CHECK_COOLDOWN_MS) return true
    checkedAt.delete(key)
    return false
  }

  const markChecked = (key: string) => {
    checkedAt.delete(key)
    checkedAt.set(key, Date.now())
    if (checkedAt.size > MAX_CHECKED) {
      const oldest = checkedAt.keys().next().value
      if (oldest) checkedAt.delete(oldest)
    }
  }

  async function callContract(chainId: number, token: string, fn: 'decimals' | 'symbol' | 'name') {
    const response = await deps.rpc(chainId, 'eth_call', [
      { to: token, data: erc20Interface.encodeFunctionData(fn) },
      'latest'
    ])
    if (typeof response !== 'string') throw new Error(`Missing ${fn} result`)
    return erc20Interface.decodeFunctionResult(fn, response)[0]
  }

  async function readBalance(chainId: number, token: string, account: string): Promise<bigint> {
    const response = await deps.rpc(chainId, 'eth_call', [
      { to: token, data: `0x70a08231${topicFor(account).slice(2)}` },
      'latest'
    ])
    if (typeof response !== 'string' || !/^0x[0-9a-fA-F]{64}$/u.test(response)) {
      throw new Error('Invalid balanceOf result')
    }
    return BigInt(response)
  }

  async function resolveTokenMetadata(chainId: number, token: string): Promise<Token | undefined> {
    const catalog = deps.catalogToken?.(chainId, token)
    if (catalog) {
      return {
        chainId,
        address: token,
        name: catalog.name,
        symbol: catalog.symbol,
        decimals: catalog.decimals,
        logoURI: catalog.logoURI || ''
      }
    }

    const [rawDecimals, rawSymbol, rawName] = await Promise.all([
      callContract(chainId, token, 'decimals')
        .then((value) => toNumber(value))
        .catch(() => undefined),
      callContract(chainId, token, 'symbol').catch(() => ''),
      callContract(chainId, token, 'name').catch(() => '')
    ])

    if (
      rawDecimals === undefined ||
      !Number.isInteger(rawDecimals) ||
      rawDecimals < 0 ||
      rawDecimals > MAX_DECIMALS
    ) {
      return undefined
    }

    const symbol = sanitizeText(rawSymbol, MAX_SYMBOL_LENGTH)
    if (!symbol) return undefined

    const name = sanitizeText(rawName, MAX_NAME_LENGTH) || symbol
    return {
      chainId,
      address: token,
      name,
      symbol,
      decimals: rawDecimals,
      logoURI: ''
    }
  }

  async function processJob({ chainId, account, token }: DiscoveryJob) {
    const key = jobKey(chainId, account, token)
    try {
      if (
        !deps.active() ||
        !deps.isAccountTracked(account) ||
        deps.isTrackedToken(chainId, account, token) ||
        deps.isExcludedToken(chainId, token)
      ) {
        return
      }

      const balance = await readBalance(chainId, token, account)
      markChecked(key)
      if (balance <= 0n || !deps.active()) return

      const metadata = await resolveTokenMetadata(chainId, token)
      if (
        !metadata ||
        !deps.active() ||
        !deps.isAccountTracked(account) ||
        deps.isTrackedToken(chainId, account, token) ||
        deps.isExcludedToken(chainId, token)
      ) {
        return
      }

      const tokenBalance: TokenBalance = {
        ...metadata,
        balance: toBeHex(balance),
        displayBalance: new BigNumber(balance.toString()).shiftedBy(-metadata.decimals).toString()
      }
      deps.retainTokenBalance(account, tokenBalance)
    } catch {
      // Malformed, non-ERC-20, or unavailable contracts are ignored without disrupting Activity.
    } finally {
      queuedKeys.delete(key)
      activeCount--
      pump()
    }
  }

  function pump() {
    while (activeCount < MAX_CONCURRENT && queue.length) {
      const next = queue.shift()!
      if (!deps.active()) {
        queuedKeys.delete(jobKey(next.chainId, next.account, next.token))
        continue
      }
      activeCount++
      void processJob(next)
    }
  }

  function enqueue(chainId: number, candidates: ObservedTokenCandidate[]) {
    if (!deps.active()) return
    for (const candidate of candidates) {
      const account = candidate.account.toLowerCase()
      const token = candidate.token.toLowerCase()
      const key = jobKey(chainId, account, token)
      if (
        queuedKeys.has(key) ||
        isRecentlyChecked(key) ||
        !deps.isAccountTracked(account) ||
        deps.isTrackedToken(chainId, account, token) ||
        deps.isExcludedToken(chainId, token)
      ) {
        continue
      }
      if (queue.length >= MAX_QUEUED) break
      queuedKeys.add(key)
      queue.push({ chainId, account, token })
    }
    pump()
  }

  return { enqueue }
}
