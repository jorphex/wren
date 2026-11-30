import { Interface } from 'ethers'

import { createTokenDiscovery, createTokenDiscoveryRPC } from '../../main/tokenDiscovery'
import { createAlchemyHoldings } from '../../main/alchemyHoldings'
import TokenLoader from '../../main/externalData/inventory/tokens'
import { createDappClient, startJsonRpcFixture } from './support/harness'

const account = '0x1111111111111111111111111111111111111111'
const chainId = 8453
const incomingToken = '0x2222222222222222222222222222222222222222'
const blockHash = `0x${'a'.repeat(64)}`
const erc20 = new Interface([
  'function balanceOf(address) returns (uint256)',
  'function name() returns (string)',
  'function symbol() returns (string)',
  'function decimals() returns (uint8)',
  'function totalSupply() returns (uint256)'
])

let server
afterEach(async () => {
  await server?.close()
})

it('previews and tracks positive catalog and recent holdings through the configured RPC', async () => {
  const [catalogToken] = new TokenLoader().getTokens([chainId])
  const methods = new Set()
  server = await startJsonRpcFixture(({ method, params }) => {
    methods.add(method)
    if (method === 'eth_getBlockByNumber') {
      expect(params).toEqual(['0x64', false])
      return { result: { hash: blockHash } }
    }
    if (method === 'eth_getCode') {
      expect(params).toEqual([incomingToken, 'latest'])
      return { result: '0x6000' }
    }
    const [{ to, data }, block] = params
    expect(method).toBe('eth_call')
    expect(block).toBe('latest')
    const call = erc20.parseTransaction({ data })
    if (call.name === 'balanceOf') {
      expect(call.args[0].toLowerCase()).toBe(account)
      const balance = to === catalogToken.address || to === incomingToken ? 123n : 0n
      return { result: erc20.encodeFunctionResult(call.name, [balance]) }
    }
    expect(to).toBe(incomingToken)
    return {
      result: erc20.encodeFunctionResult(call.name, [
        { name: 'Recent Token', symbol: 'NEW', decimals: 2, totalSupply: 1000n }[call.name]
      ])
    }
  })
  const client = createDappClient(server.url, 'https://find-tokens.invalid')
  const connection = {
    send(payload, callback, target) {
      expect(target).toEqual({ type: 'ethereum', id: chainId })
      const { id, jsonrpc } = payload
      client.request(payload.method, payload.params).then(
        (result) => callback({ id, jsonrpc, result }),
        (error) => callback({ id, jsonrpc, error })
      )
    }
  }
  const track = jest.fn()
  const discovery = createTokenDiscovery({
    rpc: createTokenDiscoveryRPC(connection),
    getNetwork: () => ({
      routes: 'loopback',
      known: new Set(),
      incoming: [{ account, token: incomingToken, blockNumber: 100, blockHash, timestamp: Date.now() }]
    }),
    track
  })
  const catalog = { account, chainId, source: 'catalog' }
  await expect(discovery.preview(catalog, 0)).resolves.toMatchObject({
    partial: false,
    matches: [
      {
        address: catalogToken.address,
        decimals: catalogToken.decimals,
        balance: '0x7b'
      }
    ]
  })
  const activity = { account, chainId, source: 'activity' }
  const recent = { address: incomingToken, chainId, name: 'Recent Token', symbol: 'NEW', decimals: 2 }
  await expect(discovery.preview(activity, 0)).resolves.toMatchObject({
    partial: false,
    matches: [{ ...recent, balance: '0x7b' }]
  })
  expect(track).not.toHaveBeenCalled()
  await discovery.add(activity, incomingToken)
  expect(track).toHaveBeenCalledWith(account, recent, { balance: '0x7b', displayBalance: '1.23' })
  expect(methods).toEqual(new Set(['eth_call', 'eth_getBlockByNumber', 'eth_getCode']))
})

const alchemy = { account, chainId, source: 'alchemy', lookupId: '77777777-7777-4777-8777-777777777777' }
const second = '0x4444444444444444444444444444444444444444'
const foreign = '0x3333333333333333333333333333333333333333'
const key = 'fixture-alchemy-key-001'
const holding = (tokenAddress, tokenBalance = '0x1') => ({
  address: account,
  network: 'base-mainnet',
  tokenAddress,
  tokenBalance
})
const page = (tokens, pageKey) => Response.json({ data: { tokens, pageKey } })

async function openAlchemyFixture(
  respond,
  credential = { load: async () => key, getRevision: () => 0 },
  beforeRpc = () => {}
) {
  let routes = 'loopback'
  let current = true
  const owner = { document: {}, current: () => current }
  const track = jest.fn()
  server = await startJsonRpcFixture(async ({ method, params }) => {
    await beforeRpc(method, params)
    if (method === 'eth_getCode') return { result: '0x6000' }
    const [{ to, data }] = params
    const { name } = erc20.parseTransaction({ data })
    const values = {
      balanceOf: to === incomingToken ? 250n : 0n,
      name: 'Verified token',
      symbol: 'VFY',
      decimals: 2,
      totalSupply: 1000n
    }
    return { result: erc20.encodeFunctionResult(name, [values[name]]) }
  })
  const client = createDappClient(server.url, 'https://find-tokens.invalid')
  const requests = []
  const discovery = createTokenDiscovery({
    getNetwork: (scope) =>
      scope.account === account ? { routes, known: new Set(), incoming: [] } : undefined,
    track,
    rpc: (chain, method, params) => {
      expect(chain).toBe(chainId)
      return client.request(method, params)
    },
    alchemyHoldings: createAlchemyHoldings(credential, (url, init) => {
      expect(url).toBe('https://api.g.alchemy.com/data/v1/assets/tokens/balances/by-address')
      expect(init.headers.Authorization).toBe(`Bearer ${key}`)
      expect(init.redirect).toBe('error')
      const input = JSON.parse(init.body)
      expect(input.addresses).toEqual([{ address: account, networks: ['base-mainnet'] }])
      expect(input.includeNativeTokens).toBe(false)
      expect(input.includeErc20Tokens).toBe(true)
      requests.push(input.pageKey)
      return respond(input.pageKey, init.signal)
    })
  })
  return {
    discovery,
    owner,
    track,
    requests,
    switchDocument: () => {
      current = false
    },
    changeRpc: () => {
      routes = 'replacement'
    }
  }
}

it('finds tokens after two empty pages, preserves continuation and rechecks before adding', async () => {
  const { discovery, owner, track, requests } = await openAlchemyFixture(async (cursor) => {
    switch (cursor) {
      case undefined:
        return page([holding(second, '0x00')], 'second')
      case 'second':
        return page([holding(incomingToken, '0x0')], 'third')
      case 'third':
        return page(
          [holding(incomingToken), { ...holding(foreign), address: foreign }, holding(second)],
          'fourth'
        )
      default:
        return page([holding(incomingToken)])
    }
  })
  await expect(discovery.add(alchemy, incomingToken, owner)).rejects.toThrow('alchemy-lookup-expired')
  expect(requests).toEqual([])
  const first = await discovery.preview(alchemy, 0, owner)
  expect(first).toEqual({
    success: true,
    next: 1,
    partial: true,
    matches: [
      { address: incomingToken, chainId, name: 'Verified token', symbol: 'VFY', decimals: 2, balance: '0xfa' }
    ]
  })
  expect(JSON.stringify(first)).not.toContain('fourth')
  expect(requests).toEqual([undefined, 'second', 'third'])
  await expect(discovery.preview(alchemy, 1, { ...owner, document: {} })).rejects.toThrow(
    'alchemy-lookup-expired'
  )
  await expect(discovery.add(alchemy, foreign, owner)).rejects.toThrow('Token is no longer discoverable')
  expect(track).not.toHaveBeenCalled()
  await expect(discovery.preview(alchemy, 1, owner)).resolves.toMatchObject({ matches: [], next: null })
  await discovery.add(alchemy, incomingToken, owner)
  expect(track).toHaveBeenCalledWith(account, expect.objectContaining({ address: incomingToken, chainId }), {
    balance: '0xfa',
    displayBalance: '2.5'
  })
  expect(requests).toEqual([undefined, 'second', 'third', 'fourth'])
})

it('retains verified matches when Alchemy rate-limits the next page and permits an explicit retry', async () => {
  let limited = true
  const { discovery, owner, requests } = await openAlchemyFixture(async (cursor) =>
    cursor ? (limited ? Response.json({}, { status: 429 }) : page([])) : page([holding(incomingToken)], 'p2')
  )
  await expect(discovery.preview(alchemy, 0, owner)).resolves.toMatchObject({
    matches: [expect.objectContaining({ address: incomingToken })],
    next: 1,
    partial: true
  })
  await expect(discovery.preview(alchemy, 1, owner)).rejects.toThrow('alchemy-rate-limited')
  limited = false
  await expect(discovery.preview(alchemy, 1, owner)).resolves.toMatchObject({ matches: [], next: null })
  expect(requests).toEqual([undefined, 'p2', 'p2', 'p2'])
})

it('rechecks a failed RPC candidate on load more without querying Alchemy again', async () => {
  let rpcFails = true
  const { discovery, owner, requests } = await openAlchemyFixture(
    async () => page([holding(incomingToken)]),
    undefined,
    () => {
      if (rpcFails) throw new Error('fixture RPC unavailable')
    }
  )
  await expect(discovery.preview(alchemy, 0, owner)).resolves.toMatchObject({
    matches: [],
    next: 1,
    partial: true
  })
  rpcFails = false
  await expect(discovery.preview(alchemy, 1, owner)).resolves.toMatchObject({
    matches: [expect.objectContaining({ address: incomingToken })],
    next: null,
    partial: false
  })
  expect(requests).toEqual([undefined])
})

it('does not start new RPC reads after canceling a lookup during balance verification', async () => {
  let entered
  let resume
  const started = new Promise((resolve) => {
    entered = resolve
  })
  const release = new Promise((resolve) => {
    resume = resolve
  })
  const calls = []
  const { discovery, owner } = await openAlchemyFixture(
    async () => page([holding(incomingToken)]),
    undefined,
    async (method, params) => {
      const command = method === 'eth_call' ? erc20.parseTransaction(params[0]).name : method
      calls.push(command)
      if (command === 'balanceOf') {
        entered()
        await release
      }
    }
  )
  const pending = discovery.preview(alchemy, 0, owner)
  await started
  discovery.cancelAlchemy(alchemy, owner)
  resume()
  await expect(pending).rejects.toThrow('alchemy-lookup-expired')
  expect(calls).toEqual(['balanceOf'])
})

it('rejects unsupported networks and missing or rejected keys without exposing provider errors', async () => {
  let currentKey
  const { discovery, owner, requests } = await openAlchemyFixture(
    async () => Response.json({ message: key }, { status: 401 }),
    { load: async () => currentKey, getRevision: () => 0 }
  )
  await expect(discovery.preview(alchemy, 0, owner)).rejects.toThrow('alchemy-key-required')
  expect(requests).toEqual([])
  currentKey = key
  await expect(discovery.preview({ ...alchemy, chainId: 1 }, 0, owner)).rejects.toThrow('alchemy-unavailable')
  expect(requests).toEqual([])
  await expect(discovery.preview(alchemy, 0, owner)).rejects.toThrow('alchemy-key-rejected')
  expect(requests).toHaveLength(1)
})

it.each([
  ['cancellation', ({ discovery, owner }) => discovery.cancelAlchemy(alchemy, owner)],
  ['dashboard replacement', ({ switchDocument }) => switchDocument()],
  ['RPC route change', ({ changeRpc }) => changeRpc()]
])('keeps %s during Keychain access from sending an Alchemy request', async (_reason, invalidate) => {
  const started = Promise.withResolvers()
  const unlocked = Promise.withResolvers()
  const fixture = await openAlchemyFixture(async () => page([holding(incomingToken)]), {
    load: () => {
      started.resolve()
      return unlocked.promise
    },
    getRevision: () => 0
  })
  const { discovery, owner, requests } = fixture

  const pending = discovery.preview(alchemy, 0, owner)
  await started.promise
  invalidate(fixture)
  unlocked.resolve(key)

  await expect(pending).rejects.toThrow('alchemy-lookup-expired')
  expect(requests).toEqual([])
})

it('keeps a replaced key from reaching Alchemy after the credential read resolves', async () => {
  const started = Promise.withResolvers()
  const unlocked = Promise.withResolvers()
  let revision = 0
  const { discovery, owner, requests } = await openAlchemyFixture(
    async () => page([holding(incomingToken)]),
    {
      load: () => {
        started.resolve()
        return unlocked.promise
      },
      getRevision: () => revision
    }
  )

  const pending = discovery.preview(alchemy, 0, owner)
  await started.promise
  unlocked.resolve(key)
  revision += 1

  await expect(pending).rejects.toThrow('alchemy-lookup-expired')
  expect(requests).toEqual([])
  await expect(discovery.preview(alchemy, 0, owner)).resolves.toMatchObject({ success: true })
  expect(requests).toEqual([undefined])
})

it('cancels a pending provider request and expires results after a document or RPC change', async () => {
  let release
  let pause = true
  const started = new Promise((resolve) => {
    release = resolve
  })
  const { discovery, owner, track, switchDocument, changeRpc } = await openAlchemyFixture(
    async (_, signal) => {
      if (!pause) return page([holding(incomingToken)])
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        release()
      })
    }
  )
  const pending = discovery.preview(alchemy, 0, owner)
  await started
  discovery.cancelAlchemy(alchemy, owner)
  await expect(pending).rejects.toThrow('alchemy-lookup-expired')
  pause = false
  await discovery.preview(alchemy, 0, owner)
  changeRpc()
  await expect(discovery.add(alchemy, incomingToken, owner)).rejects.toThrow('alchemy-lookup-expired')
  await discovery.preview(alchemy, 0, owner)
  switchDocument()
  await expect(discovery.add(alchemy, incomingToken, owner)).rejects.toThrow('alchemy-lookup-expired')
  expect(track).not.toHaveBeenCalled()
})
