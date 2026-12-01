import { once } from 'node:events'
import { createServer } from 'node:http'
import createEns, { createEnsRpcProvider } from '../../../main/nebula/ens'

function createProvider() {
  return {
    connected: true,
    request: jest.fn().mockResolvedValue('0x1'),
    once: jest.fn()
  }
}

test('resolves the Ethereum address with only the recipient record', async () => {
  const resolver = { getAddress: jest.fn().mockResolvedValue('0xABCDEF') }
  const web3 = { getResolver: jest.fn().mockResolvedValue(resolver), lookupAddress: jest.fn() }
  const ens = createEns(createProvider(), web3)

  await expect(ens.resolve('frame.eth')).resolves.toEqual({
    name: 'frame.eth',
    chain: '0x1',
    addresses: { eth: '0xabcdef' }
  })
  expect(resolver.getAddress).toHaveBeenCalledWith()
  expect(jest.getTimerCount()).toBe(0)
})

test('performs resilient single and batch reverse lookups', async () => {
  const web3 = {
    getResolver: jest.fn(),
    lookupAddress: jest.fn((address) =>
      address === '0x1' ? Promise.resolve('frame.eth') : Promise.reject(new Error('not configured'))
    )
  }
  const ens = createEns(createProvider(), web3)

  await expect(ens.reverseLookup(['0x1', '0x2'])).resolves.toEqual(['frame.eth', ''])
  await expect(ens.reverseLookup('0x1')).resolves.toEqual(['frame.eth'])
})

test('rejects names without a configured resolver', async () => {
  const web3 = { getResolver: jest.fn().mockResolvedValue(null), lookupAddress: jest.fn() }
  const ens = createEns(createProvider(), web3)

  await expect(ens.resolve('missing.eth')).rejects.toThrow('No ENS resolver configured')
})

test('blocks off-chain ENS transport and stops fallback when disabled mid-lookup', async () => {
  jest.useRealTimers()
  const controller = new AbortController()
  let signal = AbortSignal.abort()
  const requests = []
  let disconnected
  const server = createServer((request, response) => {
    requests.push(request.url)
    if (request.url === '/redirect') {
      response.writeHead(307, { Location: `http://127.0.0.1:${server.address().port}/cancel` })
      response.end()
      return
    }
    if (request.url === '/cancel') {
      disconnected = once(request.socket, 'close', { signal: AbortSignal.timeout(1500) }).then(
        () => true,
        () => false
      )
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.write('{"data":"')
      controller.abort()
      return
    }
    response.statusCode = request.url === '/retry' ? 500 : 200
    response.end(JSON.stringify(request.url === '/retry' ? {} : { data: '0x01' }))
  })
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const gateway = `http://127.0.0.1:${server.address().port}`
    const provider = createEnsRpcProvider(createProvider(), () => signal)
    const lookup = (...paths) =>
      provider.ccipReadFetch(
        { to: '0x0000000000000000000000000000000000000001' },
        '0x1234',
        paths.map((path) => gateway + path)
      )
    await expect(lookup('/retry', '/ok')).resolves.toBeNull()
    expect(requests).toEqual([])
    signal = controller.signal
    await expect(lookup('/retry', '/ok')).resolves.toBe('0x01')
    await expect(lookup('/redirect', '/never')).resolves.toBeNull()
    expect(await disconnected).toBe(true)
    expect(requests).toEqual(['/retry', '/ok', '/redirect', '/cancel'])
  } finally {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    jest.useFakeTimers()
  }
})
