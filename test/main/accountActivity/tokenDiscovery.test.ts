import { Interface } from 'ethers'
import { createActivityTokenDiscovery } from '../../../main/accountActivity/tokenDiscovery'

const erc20 = new Interface([
  'function balanceOf(address owner) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
  'function name() view returns (string)'
])

const account = '0x0000000000000000000000000000000000000001'
const tokenA = '0x00000000000000000000000000000000000000aa'
const tokenB = '0x00000000000000000000000000000000000000bb'

const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

const encodeCall = (fn: string, value: unknown) => erc20.encodeFunctionResult(fn, [value])

it('fetches bounded metadata and retains a valid non-zero ERC-20 holding', async () => {
  const retained: unknown[] = []
  const rpc = jest.fn(async (_chainId, _method, [call]) => {
    const data = (call as { data: string }).data
    if (data.startsWith('0x70a08231')) return encodeCall('balanceOf', 1500000n)
    if (data === erc20.encodeFunctionData('decimals')) return encodeCall('decimals', 6)
    if (data === erc20.encodeFunctionData('symbol')) return encodeCall('symbol', 'USDC')
    if (data === erc20.encodeFunctionData('name')) return encodeCall('name', 'USD Coin')
    throw new Error(`Unexpected call: ${data}`)
  })

  const discovery = createActivityTokenDiscovery({
    rpc,
    active: () => true,
    isAccountTracked: (addr) => addr === account,
    isTrackedToken: () => false,
    isExcludedToken: () => false,
    retainTokenBalance: (owner, balance) => retained.push({ owner, balance })
  })

  discovery.enqueue(8453, [{ account, token: tokenA }])
  await flush()

  expect(retained).toEqual([
    {
      owner: account,
      balance: {
        chainId: 8453,
        address: tokenA,
        name: 'USD Coin',
        symbol: 'USDC',
        decimals: 6,
        logoURI: '',
        balance: '0x16e360',
        displayBalance: '1.5'
      }
    }
  ])

  // Re-enqueuing the same (chain, account, token) is deduplicated without extra RPC calls.
  const callsAfterFirst = rpc.mock.calls.length
  discovery.enqueue(8453, [{ account, token: tokenA }])
  await flush()
  expect(rpc.mock.calls.length).toBe(callsAfterFirst)
})

it('uses catalog metadata without extra metadata RPC calls when available', async () => {
  const retained: unknown[] = []
  const rpc = jest.fn(async (_chainId, _method, [call]) => {
    const data = (call as { data: string }).data
    if (data.startsWith('0x70a08231')) return encodeCall('balanceOf', 2500000000000000000n)
    throw new Error(`Unexpected metadata call: ${data}`)
  })

  const discovery = createActivityTokenDiscovery({
    rpc,
    active: () => true,
    isAccountTracked: () => true,
    isTrackedToken: () => false,
    isExcludedToken: () => false,
    catalogToken: (chainId, address) => ({
      chainId,
      address,
      name: 'Wrapped Ether',
      symbol: 'WETH',
      decimals: 18,
      logoURI: 'https://example.test/weth.png'
    }),
    retainTokenBalance: (_owner, balance) => retained.push(balance)
  })

  discovery.enqueue(1, [{ account, token: tokenA }])
  await flush()

  expect(rpc).toHaveBeenCalledTimes(1)
  expect(retained).toEqual([
    expect.objectContaining({
      chainId: 1,
      address: tokenA,
      symbol: 'WETH',
      decimals: 18,
      logoURI: 'https://example.test/weth.png',
      displayBalance: '2.5'
    })
  ])
})

it('stops after balanceOf when balance is zero and skips tracked or excluded tokens', async () => {
  const retained: unknown[] = []
  const rpc = jest.fn(async () => encodeCall('balanceOf', 0n))

  const discovery = createActivityTokenDiscovery({
    rpc,
    active: () => true,
    isAccountTracked: () => true,
    isTrackedToken: (_chainId, _account, token) => token === tokenB,
    isExcludedToken: (_chainId, token) => token === '0x00000000000000000000000000000000000000cc',
    retainTokenBalance: (_owner, balance) => retained.push(balance)
  })

  discovery.enqueue(1, [
    { account, token: tokenA },
    { account, token: tokenB },
    { account, token: '0x00000000000000000000000000000000000000cc' }
  ])
  await flush()

  expect(rpc).toHaveBeenCalledTimes(1)
  expect(retained).toEqual([])
})

it('rejects contracts with invalid decimals or control characters in symbol', async () => {
  const retained: unknown[] = []
  const rpc = jest.fn(async (_chainId, _method, [call]) => {
    const { to, data } = call as { to: string; data: string }
    if (data.startsWith('0x70a08231')) return encodeCall('balanceOf', 100n)
    if (to === tokenA) {
      if (data === erc20.encodeFunctionData('decimals')) return encodeCall('decimals', 50)
      if (data === erc20.encodeFunctionData('symbol')) return encodeCall('symbol', 'BADDEC')
      if (data === erc20.encodeFunctionData('name')) return encodeCall('name', 'Bad Decimals')
    }
    if (to === tokenB) {
      if (data === erc20.encodeFunctionData('decimals')) return encodeCall('decimals', 18)
      if (data === erc20.encodeFunctionData('symbol')) return encodeCall('symbol', 'SPAM\nTOKEN')
      if (data === erc20.encodeFunctionData('name')) return encodeCall('name', 'Spam')
    }
    throw new Error('unexpected')
  })

  const discovery = createActivityTokenDiscovery({
    rpc,
    active: () => true,
    isAccountTracked: () => true,
    isTrackedToken: () => false,
    isExcludedToken: () => false,
    retainTokenBalance: (_owner, balance) => retained.push(balance)
  })

  discovery.enqueue(1, [
    { account, token: tokenA },
    { account, token: tokenB }
  ])
  await flush()

  expect(retained).toEqual([])
})

it('does not retain tokens after discovery becomes inactive', async () => {
  let active = true
  let releaseBalance!: (value: string) => void
  const retained: unknown[] = []
  const rpc = jest.fn(
    () =>
      new Promise<string>((resolve) => {
        releaseBalance = resolve
      })
  )

  const discovery = createActivityTokenDiscovery({
    rpc,
    active: () => active,
    isAccountTracked: () => true,
    isTrackedToken: () => false,
    isExcludedToken: () => false,
    retainTokenBalance: (_owner, balance) => retained.push(balance)
  })

  discovery.enqueue(1, [{ account, token: tokenA }])
  active = false
  releaseBalance(encodeCall('balanceOf', 100n))
  await flush()

  expect(retained).toEqual([])
})
