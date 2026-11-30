import BigNumber from 'bignumber.js'
import { Interface } from 'ethers'

import { toTokenId } from '../resources/domain/balance'
import { toRpcQuantity } from '../resources/domain/transaction/quantity'
import { AlchemyDiscoveryError, type createAlchemyHoldings } from './alchemyHoldings'
import TokenLoader from './externalData/inventory/tokens'
import { createChainEvidenceRequest } from './provider/walletCallEvidenceRPC'
import type { Token } from './store/state'
import {
  INCOMING_TOKEN_REFERENCE_TTL,
  type IncomingTokenReference
} from './store/state/types/accountActivity'

export const TOKEN_DISCOVERY_PAGE_SIZE = 16
const ALCHEMY_SESSION_MS = 10 * 60_000
const ALCHEMY_PAGES_PER_ACTION = 3
const ALCHEMY_PAGES_PER_SEARCH = 30
const ALCHEMY_CHECKS_PER_ACTION = 8
type Scope = { account: string; chainId: number }
type AlchemyScope = Scope & { source: 'alchemy'; lookupId: string }
export type DiscoveryScope = (Scope & { source: 'activity' | 'catalog' }) | AlchemyScope
type LookupOwner = { document: object; current: () => boolean }
type DiscoveryNetwork = {
  routes: string
  provider?: object | null
  known: ReadonlySet<string>
  incoming: IncomingTokenReference[]
}
type Rpc = (
  chainId: number,
  method: 'eth_call' | 'eth_getBlockByNumber' | 'eth_getCode',
  params: readonly unknown[]
) => Promise<unknown>
type DiscoveredToken = Omit<Token, 'logoURI'> & { balance: string }
type Target = { address: string; receipt?: IncomingTokenReference; skip: boolean }
type AlchemySearch = {
  owner: LookupOwner
  scope: AlchemyScope
  network: DiscoveryNetwork
  expires: number
  controller: AbortController
  cursor: string | undefined
  cursors: Set<string>
  seen: Set<string>
  verified: Set<string>
  retries: Set<string>
  queued: string[]
  pages: number
  next: number
  exhausted: boolean
  partial: boolean
}

const erc20 = new Interface([
  'function balanceOf(address) view returns (uint256)',
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)'
])
const ADDRESS = /^0x[0-9a-f]{40}$/u
const word = /^0x[0-9a-fA-F]{64}$/u

const tokenText = (value: unknown, max: number) => {
  const text = typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim() : ''
  return text && text.length <= max ? text : undefined
}

export function createTokenDiscoveryRPC(connection: Parameters<typeof createChainEvidenceRequest>[0]): Rpc {
  return createChainEvidenceRequest(connection, { timeoutMs: 8_000 })
}

export function createTokenDiscovery({
  rpc,
  getNetwork,
  track,
  alchemyHoldings,
  catalog = new TokenLoader(),
  now = Date.now
}: {
  rpc: Rpc
  getNetwork: (scope: DiscoveryScope) => DiscoveryNetwork | undefined
  track: (account: string, token: Token, balance: { balance: string; displayBalance: string }) => void
  alchemyHoldings?: ReturnType<typeof createAlchemyHoldings>
  catalog?: TokenLoader
  now?: () => number
}) {
  const pages = new Map<number, Map<string, Token>>()
  const pending = new Set<string>()
  let alchemySearch: AlchemySearch | undefined
  let alchemyExpiry: ReturnType<typeof setTimeout> | undefined

  function clearAlchemy() {
    const current = alchemySearch
    alchemySearch = undefined
    clearTimeout(alchemyExpiry)
    alchemyExpiry = undefined
    current?.controller.abort()
  }

  function ownsAlchemy(search: AlchemySearch, scope: AlchemyScope, owner?: LookupOwner) {
    return (
      owner?.document === search.owner.document &&
      search.scope.lookupId === scope.lookupId &&
      search.scope.account === scope.account &&
      search.scope.chainId === scope.chainId
    )
  }

  function searchCurrent(search: AlchemySearch) {
    return (
      alchemySearch === search &&
      search.owner.current() &&
      now() < search.expires &&
      isCurrent(search.scope, search.network)
    )
  }

  function currentAlchemy(scope: AlchemyScope, owner?: LookupOwner) {
    if (!alchemySearch || !ownsAlchemy(alchemySearch, scope, owner) || !searchCurrent(alchemySearch))
      throw new AlchemyDiscoveryError('alchemy-lookup-expired')
    return alchemySearch
  }

  function allowedTokens(chainId: number, network: DiscoveryNetwork) {
    const blocked = new Set(catalog.getDiscoveryExclusions([chainId]).map(toTokenId))
    return (address: string) =>
      ADDRESS.test(address) &&
      !network.known.has(toTokenId({ chainId, address })) &&
      !blocked.has(toTokenId({ chainId, address }))
  }

  function loadCatalog(chainId: number) {
    let tokens = pages.get(chainId)
    if (!tokens) {
      tokens = new Map(catalog.getTokens([chainId]).map((token) => [token.address.toLowerCase(), token]))
      pages.set(chainId, tokens)
    }
    return tokens
  }

  function targets(scope: Exclude<DiscoveryScope, AlchemyScope>, network: DiscoveryNetwork): Target[] {
    const { account, chainId, source } = scope
    const allowed = allowedTokens(chainId, network)
    if (source === 'activity') {
      const cutoff = now() - INCOMING_TOKEN_REFERENCE_TTL
      return network.incoming
        .filter((ref) => ref.account === account && ref.timestamp > cutoff)
        .reverse()
        .map((receipt) => ({ address: receipt.token, receipt, skip: !allowed(receipt.token) }))
    }
    // Keep page boundaries stable as a parallel balance scan adds known tokens.
    return [...loadCatalog(chainId).keys()].map((address) => ({ address, skip: !allowed(address) }))
  }

  function isCurrent(scope: DiscoveryScope, network: DiscoveryNetwork, target?: Target) {
    const current = getNetwork(scope)
    if (!current || current.routes !== network.routes || current.provider !== network.provider) return false
    const receipt = target?.receipt
    return (
      !receipt ||
      (receipt.timestamp > now() - INCOMING_TOKEN_REFERENCE_TTL &&
        current.incoming.some(
          (ref) =>
            ref.account === receipt.account &&
            ref.token === receipt.token &&
            ref.blockHash === receipt.blockHash
        ))
    )
  }

  async function read(
    scope: DiscoveryScope,
    target: Target,
    signal?: AbortSignal
  ): Promise<DiscoveredToken | undefined> {
    const { address, receipt } = target
    const { chainId, account } = scope
    if (receipt) {
      const block = await rpc(chainId, 'eth_getBlockByNumber', [
        toRpcQuantity(BigInt(receipt.blockNumber)),
        false
      ])
      if (!block || typeof block !== 'object' || !('hash' in block) || block.hash !== receipt.blockHash)
        return
    }
    const call = (method: string, args: unknown[] = []) => {
      signal?.throwIfAborted()
      return rpc(chainId, 'eth_call', [
        { to: address, data: erc20.encodeFunctionData(method, args) },
        'latest'
      ])
    }
    const raw = await call('balanceOf', [account])
    if (typeof raw !== 'string' || !word.test(raw) || BigInt(raw) === 0n) return

    const balance = toRpcQuantity(BigInt(raw))
    const known = scope.source === 'catalog' ? loadCatalog(chainId).get(address) : undefined
    if (known) {
      const { decimals } = known
      const name = tokenText(known.name, 128)
      const symbol = tokenText(known.symbol, 32)
      if (!name || !symbol || !Number.isInteger(decimals) || decimals < 0 || decimals > 255) return
      return { address, chainId, name, symbol, decimals, balance }
    }

    signal?.throwIfAborted()
    const code = await rpc(chainId, 'eth_getCode', [address, 'latest'])
    if (typeof code !== 'string' || !/^0x(?:[0-9a-fA-F]{2})+$/u.test(code)) return
    const [nameResult, symbolResult, decimalsResult, supply] = await Promise.all([
      call('name'),
      call('symbol'),
      call('decimals'),
      call('totalSupply')
    ])
    const readText = (method: string, result: unknown, max: number) =>
      typeof result === 'string' && result.length <= 4098
        ? tokenText(erc20.decodeFunctionResult(method, result)[0], max)
        : undefined
    const name = readText('name', nameResult, 128)
    const symbol = readText('symbol', symbolResult, 32)
    if (
      !name ||
      !symbol ||
      typeof decimalsResult !== 'string' ||
      !word.test(decimalsResult) ||
      BigInt(decimalsResult) > 255n ||
      typeof supply !== 'string' ||
      !word.test(supply)
    )
      return
    return {
      address,
      chainId,
      name,
      symbol,
      decimals: Number(BigInt(decimalsResult)),
      balance
    }
  }

  async function withScope<T>(scope: DiscoveryScope, operation: (network: DiscoveryNetwork) => Promise<T>) {
    const network = getNetwork(scope)
    if (!network || pending.size >= 2 || pending.has(scope.account))
      throw new Error('Token lookup unavailable')
    pending.add(scope.account)
    try {
      return await operation(network)
    } finally {
      pending.delete(scope.account)
    }
  }

  async function previewAlchemy(
    scope: AlchemyScope,
    offset: number,
    network: DiscoveryNetwork,
    owner?: LookupOwner
  ) {
    if (!owner?.current() || !alchemyHoldings) throw new AlchemyDiscoveryError('alchemy-unavailable')
    if (offset === 0) {
      clearAlchemy()
      alchemySearch = {
        owner,
        scope,
        network,
        expires: now() + ALCHEMY_SESSION_MS,
        controller: new AbortController(),
        cursor: undefined,
        cursors: new Set(),
        seen: new Set(),
        verified: new Set(),
        retries: new Set(),
        queued: [],
        pages: 0,
        next: 0,
        exhausted: false,
        partial: false
      }
      alchemyExpiry = setTimeout(clearAlchemy, ALCHEMY_SESSION_MS)
      alchemyExpiry.unref?.()
    }
    const search = currentAlchemy(scope, owner)
    if (offset !== search.next) throw new AlchemyDiscoveryError('alchemy-lookup-expired')
    const allowed = allowedTokens(scope.chainId, network)
    search.queued = search.queued.filter((address) => {
      if (allowed(address)) return true
      search.retries.delete(address)
      return false
    })
    let failure: unknown
    for (
      let request = 0;
      request < ALCHEMY_PAGES_PER_ACTION &&
      !search.exhausted &&
      search.queued.length < ALCHEMY_CHECKS_PER_ACTION;
      request++
    ) {
      try {
        const page = await alchemyHoldings(
          scope.account,
          scope.chainId,
          search.cursor,
          search.controller.signal,
          () => searchCurrent(search)
        )
        if (!searchCurrent(search)) throw new AlchemyDiscoveryError('alchemy-lookup-expired')
        for (const address of page.addresses) {
          if (search.seen.has(address)) continue
          search.seen.add(address)
          if (allowed(address)) search.queued.push(address)
        }
        search.pages++
        const end =
          !page.cursor || search.cursors.has(page.cursor) || search.pages >= ALCHEMY_PAGES_PER_SEARCH
        search.exhausted = end
        search.partial ||= page.partial || Boolean(page.cursor && end)
        search.cursor = page.cursor
        if (page.cursor) search.cursors.add(page.cursor)
      } catch (error) {
        failure = error
        break
      }
    }
    if (!searchCurrent(search)) throw new AlchemyDiscoveryError('alchemy-lookup-expired')
    if (failure && !search.queued.length) throw failure

    const candidates = search.queued.splice(0, ALCHEMY_CHECKS_PER_ACTION)
    const settled = await Promise.allSettled(
      candidates.map((address) => read(scope, { address, skip: false }, search.controller.signal))
    )
    if (!searchCurrent(search)) throw new AlchemyDiscoveryError('alchemy-lookup-expired')
    const stillAllowed = allowedTokens(scope.chainId, getNetwork(scope)!)
    const matches = settled.flatMap((result, index) => {
      const address = candidates[index]!
      const retried = search.retries.delete(address)
      if (!stillAllowed(address)) return []
      if (result.status === 'rejected') {
        if (retried) search.partial = true
        else {
          search.retries.add(address)
          search.queued.push(address)
        }
        return []
      }
      if (!result.value) return []
      search.verified.add(address)
      return [result.value]
    })
    return {
      success: true as const,
      matches,
      partial: Boolean(failure) || search.partial || search.retries.size > 0,
      next: !search.exhausted || search.queued.length ? ++search.next : null
    }
  }

  return {
    clearAlchemy,
    cancelAlchemy: (scope: AlchemyScope, owner: LookupOwner) => {
      if (alchemySearch && ownsAlchemy(alchemySearch, scope, owner)) clearAlchemy()
    },
    preview: (scope: DiscoveryScope, offset: number, owner?: LookupOwner) =>
      withScope(scope, async (network) => {
        if (scope.source === 'alchemy') return previewAlchemy(scope, offset, network, owner)
        const candidates = targets(scope, network)
        const page = candidates.slice(offset, offset + TOKEN_DISCOVERY_PAGE_SIZE)
        const settled = await Promise.allSettled(
          page.map((candidate) => (candidate.skip ? undefined : read(scope, candidate)))
        )
        if (!isCurrent(scope, network)) throw new Error('Token lookup changed')
        const matches = settled.flatMap((result, index) =>
          result.status === 'fulfilled' && result.value && isCurrent(scope, network, page[index])
            ? [result.value]
            : []
        )
        const next = offset + page.length
        return {
          success: true as const,
          matches,
          partial: settled.some((result) => result.status === 'rejected'),
          next: next < candidates.length ? next : null
        }
      }),
    add: (scope: DiscoveryScope, address: string, owner?: LookupOwner) =>
      withScope(scope, async (network) => {
        const search = scope.source === 'alchemy' ? currentAlchemy(scope, owner) : undefined
        if (network.known.has(toTokenId({ chainId: scope.chainId, address }))) return
        const target =
          scope.source === 'alchemy'
            ? search?.verified.has(address) && allowedTokens(scope.chainId, network)(address)
              ? { address, skip: false }
              : undefined
            : targets(scope, network).find((item) => item.address === address && !item.skip)
        if (!target) throw new Error('Token is no longer discoverable')
        const result = await read(scope, target, search?.controller.signal).finally(() => {
          if (search && !searchCurrent(search)) throw new AlchemyDiscoveryError('alchemy-lookup-expired')
        })
        if (!result || !isCurrent(scope, network, target)) throw new Error('Token is no longer available')
        const { balance, ...token } = result
        const current = getNetwork(scope)!
        if (current.known.has(toTokenId(token))) return
        track(scope.account, token, {
          balance,
          displayBalance: new BigNumber(balance).shiftedBy(-token.decimals).toFixed()
        })
      })
  }
}
