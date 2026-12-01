import createEns from '../../../main/nebula/ens'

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
