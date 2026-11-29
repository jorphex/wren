import { Interface } from 'ethers'

import { createTokenDiscovery, createTokenDiscoveryRPC } from '../../main/tokenDiscovery'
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
