import log from 'electron-log'
import EventEmitter, { once } from 'events'
import { addHexPrefix, intToHex } from '@ethereumjs/util'

import store from '../../../main/store'
import { GAS_PRICE_ORACLE_ADDRESS } from '../../../main/chains/optimism'
import { flushPromises, gweiToHex } from '../../util'

log.transports.console.level = false

const mockMonotonicNow = jest.fn(() => 1000)
jest.mock('perf_hooks', () => ({ performance: { now: () => mockMonotonicNow() } }))

const mockNotification = jest.fn()
jest.mock('electron', () => ({
  Notification: class {
    static isSupported() {
      return true
    }

    constructor(options) {
      this.options = options
    }

    show() {
      mockNotification(this.options)
    }
  },
  powerMonitor: {
    on: jest.fn()
  }
}))

class MockConnection extends EventEmitter {
  constructor(chainId) {
    super()

    this.connected = false

    this.connect = () => {
      if (!this.connected) {
        this.connected = true
        process.nextTick(() => this.emit('connect'))
      }
    }

    this.close = () => {
      if (this.connected) {
        this.connected = false
        this.emit('close')
      }
    }

    this.send = (payload) => {
      return new Promise((resolve, reject) => {
        if (payload.method === 'eth_getBlockByNumber') {
          return resolve(block)
        } else if (payload.method === 'eth_gasPrice') {
          return resolve(gasPrice)
        } else if (payload.method === 'eth_feeHistory') {
          return resolve(
            feeHistoryResponse || {
              baseFeePerGas: [gweiToHex(15), gweiToHex(8), gweiToHex(9), gweiToHex(8), gweiToHex(7)],
              gasUsedRatio: [0.11, 0.8, 0.2, 0.5],
              oldestBlock: '0x1',
              reward: Array(4).fill([gweiToHex(32), gweiToHex(32)])
            }
          )
        }

        return reject('unknown method!')
      })
    }

    this.sendAsync = (payload, cb) => {
      if (payload.method === 'eth_chainId') return cb(null, { result: addHexPrefix(chainId.toString(16)) })
      return cb('unknown method!')
    }
  }
}

let block, feeHistoryResponse, gasPrice, observer, connectionObserver
const fallbackTarget = 'https://polygon-fallback.example'
const staleTarget = 'https://polygon-stale.example'
const replacementTarget = 'https://polygon-replacement.example'

const state = {
  main: {
    currentNetwork: {
      type: 'ethereum',
      id: '11155111'
    },
    networks: {
      ethereum: {
        10: {
          id: 10,
          type: 'ethereum',
          name: 'OP Mainnet',
          isTestnet: false,
          on: true,
          connection: {
            endpoints: [
              {
                id: 'rpc-1',
                current: 'custom',
                on: false,
                connected: false,
                status: 'off',
                custom: 'https://optimism-review.example',
                type: '',
                network: ''
              }
            ]
          }
        },
        11155111: {
          id: 11155111,
          type: 'ethereum',
          name: 'Sepolia',
          connection: {
            endpoints: [
              {
                id: 'rpc-1',
                on: false,
                current: 'publicnode',
                status: 'loading',
                connected: false,
                type: '',
                network: '',
                custom: ''
              }
            ]
          },
          on: true
        },
        137: {
          id: 137,
          type: 'ethereum',
          name: 'Polygon',
          connection: {
            endpoints: [
              {
                id: 'rpc-1',
                on: false,
                current: 'publicnode',
                status: 'loading',
                connected: false,
                type: '',
                network: '',
                custom: ''
              },
              {
                id: 'rpc-2',
                on: false,
                current: 'custom',
                status: 'off',
                connected: false,
                type: '',
                network: '',
                custom: 'https://polygon-fallback.example'
              }
            ]
          },
          on: true
        }
      }
    },
    networksMeta: {
      ethereum: {
        10: {
          gas: { price: { levels: {} } },
          nativeCurrency: { symbol: 'ETH', usd: { price: 3500 } }
        },
        11155111: {
          gas: {
            price: {
              selected: 'standard',
              levels: { slow: '', standard: '', fast: '', asap: '', custom: '' }
            }
          }
        },
        137: {
          gas: {
            price: {
              selected: 'standard',
              levels: { slow: '', standard: '', fast: '', asap: '', custom: '' }
            }
          }
        }
      }
    }
  }
}

const fallbackConnection = new MockConnection(137)
const deferredConnections = {}
const mockEthProvider = jest.fn(
  (target) =>
    deferredConnections[target] ||
    (target === fallbackTarget ? fallbackConnection : mockConnections[target].connection)
)
jest.mock('eth-provider', () => (target, options) => mockEthProvider(target, options))
jest.mock('../../../main/store/state', () => () => state)
jest.mock('../../../main/accounts', () => ({ updatePendingFees: jest.fn() }))
jest.mock('../../../main/store/persist')

const optimismTarget = state.main.networks.ethereum[10].connection.endpoints[0].custom
const mockConnections = {
  [optimismTarget]: {
    id: '10',
    name: 'optimism',
    connection: new MockConnection(10)
  },
  'https://ethereum-sepolia-rpc.publicnode.com': {
    id: '11155111',
    name: 'sepolia',
    connection: new MockConnection(11155111)
  },
  'https://polygon-bor-rpc.publicnode.com': {
    id: '137',
    name: 'polygon',
    connection: new MockConnection(137)
  }
}

let chains

beforeAll(async () => {
  jest.useRealTimers()

  // need to import this after mocks are set up
  chains = (await import('../../../main/chains')).default
})

beforeEach(() => {
  block = {}
  feeHistoryResponse = undefined
  mockNotification.mockClear()
  Object.keys(deferredConnections).forEach((target) => delete deferredConnections[target])

  connectionObserver = store.observer(() => {
    Object.values(mockConnections).forEach((chain) => {
      const primary = store(`main.networks.ethereum.${chain.id}.connection.endpoints.0`)

      if (primary.on) {
        chain.connection.connect()
      }
    })
  })

  Object.values(mockConnections).forEach((chain) => {
    store.setGasPrices('ethereum', chain.id, {})
    store.setGasFees('ethereum', chain.id, {})
  })
})

afterEach((done) => {
  if (observer) {
    observer.remove()
  }

  if (connectionObserver) {
    connectionObserver.remove()
  }

  const activeConnection = Object.values(mockConnections).find((conn) => conn.connection.connected)

  if (!activeConnection) return done()

  chains.once('close', ({ id }) => {
    if (id === activeConnection.id) {
      done()
    } else {
      done.fail('connection error')
    }
  })

  store.toggleEndpoint('ethereum', activeConnection.id, 'rpc-1', false)
})

afterAll((done) => {
  Object.values(chains.connections).forEach((byChainId) => {
    Object.values(byChainId).forEach((connection) => connection.close(false, true))
  })
  setTimeout(done, 10)
})

describe('#send', () => {
  const payload = { id: 7, jsonrpc: '2.0', method: 'eth_testFrame' }

  it('returns one internal error and stops when no target chain is supplied', () => {
    const res = jest.fn()

    expect(() => chains.send(payload, res)).not.toThrow()

    expect(res).toHaveBeenCalledTimes(1)
    expect(res).toHaveBeenCalledWith({
      id: payload.id,
      jsonrpc: payload.jsonrpc,
      error: { message: 'Target chain did not exist for send', code: -32603 }
    })
  })

  it('returns one chain-disconnected error when the target has no connection', () => {
    const res = jest.fn()

    chains.send(payload, res, { type: 'ethereum', id: 999 })

    expect(res).toHaveBeenCalledTimes(1)
    expect(res).toHaveBeenCalledWith({
      id: payload.id,
      jsonrpc: payload.jsonrpc,
      error: { message: 'Wren is not connected to ethereum chain 999', code: 4901 }
    })
  })

  it('returns one chain-disconnected error when no provider is active', () => {
    const res = jest.fn()

    chains.send(payload, res, { type: 'ethereum', id: 137 })

    expect(res).toHaveBeenCalledTimes(1)
    expect(res).toHaveBeenCalledWith({
      id: payload.id,
      jsonrpc: payload.jsonrpc,
      error: { message: 'Wren is not connected to chain 137', code: 4901 }
    })
  })

  it('preserves an upstream error code, message, and data', () => {
    const chain = chains.connections.ethereum[137]
    const active = chain.active
    const error = { message: 'execution reverted', code: -32042, data: { reason: 'denied' } }
    chain.active = {
      connected: true,
      provider: { sendAsync: (_request, cb) => cb(error) }
    }
    const res = jest.fn()

    try {
      chains.send(payload, res, { type: 'ethereum', id: 137 })
    } finally {
      chain.active = active
    }

    expect(res).toHaveBeenCalledTimes(1)
    expect(res).toHaveBeenCalledWith({ id: payload.id, jsonrpc: payload.jsonrpc, error })
  })
})

it('identifies Wren when creating an upstream RPC provider', (done) => {
  mockEthProvider.mockClear()
  chains.once('connect', () => {
    expect(mockEthProvider).toHaveBeenCalledWith('https://polygon-bor-rpc.publicnode.com', {
      name: 'rpc-1',
      origin: 'wren'
    })
    done()
  })

  store.toggleEndpoint('ethereum', '137', 'rpc-1', true)
})

it('creates a standby provider only after the active endpoint loses connectivity', (done) => {
  mockEthProvider.mockClear()

  chains.once('connect', ({ id }) => {
    if (id !== '137') return done(new Error('connected the wrong chain'))

    try {
      expect(mockEthProvider).toHaveBeenCalledTimes(1)
      expect(mockEthProvider).toHaveBeenLastCalledWith(
        'https://polygon-bor-rpc.publicnode.com',
        expect.any(Object)
      )
    } catch (error) {
      return done(error)
    }

    chains.once('failover', ({ id: failedChainId }, { from, to }) => {
      try {
        expect(failedChainId).toBe('137')
        expect({ from, to }).toEqual({ from: 'rpc-1', to: 'rpc-2' })
        expect(mockEthProvider).toHaveBeenCalledTimes(2)
        expect(mockEthProvider).toHaveBeenLastCalledWith(fallbackTarget, expect.any(Object))
        expect(mockNotification).toHaveBeenCalledWith({
          title: 'Connection switched on Polygon',
          body: 'Now using backup RPC 2 (was 1).'
        })
      } catch (error) {
        return done(error)
      }

      chains.once('connect', ({ id: fallbackChainId }) => {
        if (fallbackChainId !== '137') return done(new Error('fallback connected the wrong chain'))

        chains.once('close', ({ id: closedChainId }) => {
          try {
            expect(closedChainId).toBe('137')
            done()
          } catch (error) {
            done(error)
          }
        })
        store.toggleEndpoint('ethereum', '137', 'rpc-1', false)
        store.toggleEndpoint('ethereum', '137', 'rpc-2', false)
      })
    })

    mockConnections['https://polygon-bor-rpc.publicnode.com'].connection.close()
    process.nextTick(() => fallbackConnection.connect())
  })

  store.toggleEndpoint('ethereum', '137', 'rpc-1', true)
  store.toggleEndpoint('ethereum', '137', 'rpc-2', true)
})

it.each([
  [1025, 25],
  [990, 0]
])('measures connection latency independently of wall-clock rollback (%s)', (finish, expected) => {
  const connection = new MockConnection(137)
  let chainIdCallback
  connection.sendAsync = (payload, cb) => {
    if (payload.method === 'eth_chainId') chainIdCallback = cb
    else cb('unknown method!')
  }
  deferredConnections[staleTarget] = connection
  const chain = chains.connections.ethereum[137]
  const wallClock = jest.spyOn(Date, 'now').mockReturnValue(10000)
  mockMonotonicNow.mockReturnValue(1000)
  try {
    chain.connectEndpoint(
      [
        {
          ...store('main.networks.ethereum.137.connection.endpoints.0'),
          current: 'custom',
          custom: staleTarget
        }
      ],
      0
    )
    connection.emit('connect')
    wallClock.mockReturnValue(5820)
    mockMonotonicNow.mockReturnValue(finish)
    chainIdCallback(null, { result: '0x89' })
    expect(store('main.networks.ethereum.137.connection.endpoints.0.latencyMs')).toBe(expected)
  } finally {
    wallClock.mockRestore()
    mockMonotonicNow.mockReturnValue(1000)
    chain.close(false)
  }
})

it('ignores deferred callbacks from a replaced URL with the same endpoint ID', () => {
  const stale = new MockConnection(137)
  const replacement = new MockConnection(137)
  let staleChainIdCallback
  let replacementChainIdCallback
  stale.sendAsync = (payload, cb) => {
    if (payload.method === 'eth_chainId') staleChainIdCallback = cb
    else cb('unknown method!')
  }
  replacement.sendAsync = (payload, cb) => {
    if (payload.method === 'eth_chainId') replacementChainIdCallback = cb
    else cb('unknown method!')
  }
  deferredConnections[staleTarget] = stale
  deferredConnections[replacementTarget] = replacement

  const chain = chains.connections.ethereum[137]
  const onConnect = jest.fn()
  chain.on('connect', onConnect)

  try {
    store.setEndpointUrl('ethereum', '137', 'rpc-1', staleTarget)
    store.toggleEndpoint('ethereum', '137', 'rpc-1', true)
    chain.connect(store('main.networks', 'ethereum', '137'))
    stale.emit('connect')
    expect(staleChainIdCallback).toEqual(expect.any(Function))

    store.setEndpointUrl('ethereum', '137', 'rpc-1', replacementTarget)
    chain.connect(store('main.networks', 'ethereum', '137'))
    expect(chain.active.provider).toBe(replacement)
    replacement.emit('connect')
    expect(replacementChainIdCallback).toEqual(expect.any(Function))

    replacementChainIdCallback(null, { result: '0x89' })
    expect(chain.active).toMatchObject({
      provider: replacement,
      connected: true,
      currentTarget: replacementTarget,
      status: 'connected'
    })

    staleChainIdCallback(new Error('stale provider failure'))
    expect(chain.active).toMatchObject({
      provider: replacement,
      connected: true,
      currentTarget: replacementTarget,
      status: 'connected'
    })
    expect(onConnect).toHaveBeenCalledTimes(1)
  } finally {
    chain.removeListener('connect', onConnect)
    store.setEndpointUrl('ethereum', '137', 'rpc-1', 'https://polygon-bor-rpc.publicnode.com')
    store.toggleEndpoint('ethereum', '137', 'rpc-1', false)
  }
})

Object.values(mockConnections).forEach((chain) => {
  it(`sets legacy gas prices on a new non-London block on ${chain.name}`, (done) => {
    gasPrice = gweiToHex(6)
    block = {
      number: addHexPrefix((8897988 - 20).toString(16))
    }

    observer = store.observer(() => {
      const gas = store(`main.networksMeta.ethereum.${chain.id}.gas.price.levels`)

      if (gas.fast) {
        expect(gas.fast).toBe(gweiToHex(6))

        done()
      }
    })

    store.toggleEndpoint('ethereum', chain.id, 'rpc-1', true)
  })

  it(`sets fee market prices on a new London block on ${chain.name}`, (done) => {
    block = {
      number: addHexPrefix((12965200).toString(16)),
      baseFeePerGas: gweiToHex(9)
    }

    const expectedBaseFee = 7e9 * 1.125 * 1.125
    const expectedPriorityFee = 32e9

    observer = store.observer(() => {
      const gas = store(`main.networksMeta.ethereum.${chain.id}.gas.price`)

      if (gas.fees.maxBaseFeePerGas) {
        expect(gas.fees.maxBaseFeePerGas).toBe(intToHex(expectedBaseFee))
        expect(gas.fees.maxPriorityFeePerGas).toBe(intToHex(expectedPriorityFee))
        expect(gas.fees.maxFeePerGas).toBe(intToHex(expectedBaseFee + expectedPriorityFee))

        expect(gas.selected).toBe('fast')
        expect(gas.levels.fast).toBe(intToHex(expectedBaseFee + expectedPriorityFee))

        done()
      }
    })

    store.toggleEndpoint('ethereum', chain.id, 'rpc-1', true)
  })
})

it('falls back to legacy gas pricing when fee history is malformed', (done) => {
  const chain = mockConnections['https://ethereum-sepolia-rpc.publicnode.com']
  gasPrice = gweiToHex(6)
  block = {
    number: addHexPrefix((12965200).toString(16)),
    baseFeePerGas: gweiToHex(9)
  }
  feeHistoryResponse = {
    baseFeePerGas: ['0x01', '0x2'],
    gasUsedRatio: [0.5],
    oldestBlock: '0x1',
    reward: [[gweiToHex(1), gweiToHex(1)]]
  }

  observer = store.observer(() => {
    const gas = store(`main.networksMeta.ethereum.${chain.id}.gas.price`)

    if (gas.levels.fast === gasPrice) {
      expect(gas.fees).toBeNull()
      done()
    }
  })

  store.toggleEndpoint('ethereum', chain.id, 'rpc-1', true)
})

it.each([
  ['a ready node', null, 'connected'],
  ['a syncing node', 'before failure', 'syncing'],
  ['a node that reports syncing during degradation', 'during failure', 'syncing']
])(
  'recovers endpoint health for %s when a fresh poll returns the same head',
  async (_label, syncing, expected) => {
    const { id: chainId, connection } = mockConnections[optimismTarget]
    const send = connection.send
    const feeHistory = jest.fn()
    const status = () => store('main.networks.ethereum', chainId, 'connection.endpoints.0.status')
    let rejectHead = false
    connection.send = (payload) => {
      if (payload.method === 'eth_getBlockByNumber' && rejectHead) {
        return Promise.reject(new Error('Temporary RPC failure'))
      }
      if (payload.method === 'eth_feeHistory') feeHistory()
      return send(payload)
    }
    block = { number: '0x01234567', baseFeePerGas: gweiToHex(7) }

    try {
      const chain = chains.connections.ethereum[chainId]
      const connected = once(chain, 'connect')
      store.toggleEndpoint('ethereum', chainId, 'rpc-1', true)
      await connected
      await flushPromises()
      expect(status()).toBe('connected')
      expect(feeHistory).toHaveBeenCalledTimes(1)

      if (syncing === 'before failure') {
        connection.emit('status', 'syncing')
        expect(status()).toBe('syncing')
      }

      const monitor = chain.active.blockMonitor
      rejectHead = true
      await monitor.getLatestBlock()
      expect(status()).toBe('degraded')

      connection.emit('status', 'connected')
      if (syncing === 'during failure') connection.emit('status', 'syncing')
      expect(status()).toBe('degraded')

      rejectHead = false
      await monitor.getLatestBlock()
      expect(status()).toBe(expected)
      expect(feeHistory).toHaveBeenCalledTimes(1)
    } finally {
      connection.send = send
    }
  }
)

it('detects sync completion without waiting for another head', async () => {
  const { id: chainId, connection } = mockConnections[optimismTarget]
  const send = connection.send
  const pending = Promise.withResolvers()
  const checkSyncing = jest
    .fn()
    .mockImplementationOnce(() => pending.promise)
    .mockResolvedValue(false)
  connection.send = (payload) => {
    if (payload.method === 'eth_subscribe') return Promise.resolve('heads')
    if (payload.method === 'eth_syncing') return checkSyncing()
    return send(payload)
  }
  block = { number: '0x01234567', baseFeePerGas: gweiToHex(7) }
  const status = () => store('main.networks.ethereum', chainId, 'connection.endpoints.0.status')

  try {
    connectionObserver.remove()
    const endpointReady = new Promise((resolve) => {
      const subscription = store.api.feed(() => {
        subscription.remove()
        resolve()
      })
    })
    store.toggleEndpoint('ethereum', chainId, 'rpc-1', true)
    await endpointReady
    jest.useFakeTimers()
    connection.connect()
    await jest.advanceTimersByTimeAsync(0)
    expect(status()).toBe('connected')

    await jest.advanceTimersByTimeAsync(15_000)
    expect(checkSyncing).not.toHaveBeenCalled()

    connection.emit('status', 'syncing')
    await jest.advanceTimersByTimeAsync(15_000)
    expect(checkSyncing).toHaveBeenCalledTimes(1)
    connection.emit('status', 'syncing')
    await jest.advanceTimersByTimeAsync(15_000)
    expect(checkSyncing).toHaveBeenCalledTimes(1)

    pending.reject(new Error('Temporary RPC failure'))
    await flushPromises()
    expect(status()).toBe('syncing')
    await jest.advanceTimersByTimeAsync(15_000)
    expect(status()).toBe('connected')

    await jest.advanceTimersByTimeAsync(30_000)
    expect(checkSyncing).toHaveBeenCalledTimes(2)
  } finally {
    jest.useRealTimers()
    connection.send = send
  }
})

it.each([
  ['a custom WebSocket URL', 'ws://optimism-review.example', 'ws'],
  ['the Local preset over WebSocket', 'direct', 'ws'],
  ['the Local preset over IPC', 'direct', 'ipc']
])('releases an unanswered sync check and retries on %s', async (_label, target, protocol) => {
  const { id: chainId, connection } = mockConnections[optimismTarget]
  const chain = chains.connections.ethereum[chainId]
  const send = connection.send
  const socket = Object.assign(new EventEmitter(), { send: jest.fn() })
  const endpointStatus = () => store('main.networks.ethereum', chainId, 'connection.endpoints.0.status')
  deferredConnections[target] = connection
  connection.connection = socket
  connection.send = (payload) =>
    payload.method === 'eth_subscribe' ? Promise.resolve('heads') : send(payload)
  block = { number: '0x01234567', baseFeePerGas: gweiToHex(7) }

  try {
    connectionObserver.remove()
    // Drain the real store notification before switching to the fake clock.
    const endpointConfigured = new Promise((resolve) => {
      const subscription = store.api.feed(() => {
        subscription.remove()
        resolve()
      })
    })
    store.setEndpoint('ethereum', chainId, 'rpc-1', {
      current: target === 'direct' ? 'local' : 'custom',
      custom: target === 'direct' ? optimismTarget : target
    })
    await endpointConfigured
    jest.useFakeTimers()
    store.toggleEndpoint('ethereum', chainId, 'rpc-1', true)
    await jest.advanceTimersByTimeAsync(10)
    socket.connection = { target: { protocol } }
    connection.connect()
    await jest.advanceTimersByTimeAsync(0)
    expect(endpointStatus()).toBe('connected')

    connection.emit('status', 'syncing')
    await jest.advanceTimersByTimeAsync(15_000)
    expect(socket.send).toHaveBeenCalledTimes(1)
    const [[first]] = socket.send.mock.calls
    expect(socket.listenerCount('payload')).toBe(1)

    await jest.advanceTimersByTimeAsync(5_000)
    expect(socket.listenerCount('payload')).toBe(0)
    await jest.advanceTimersByTimeAsync(15_000)
    expect(socket.send).toHaveBeenCalledTimes(2)
    const [, [retry]] = socket.send.mock.calls
    expect(retry.id).not.toBe(first.id)

    socket.emit('payload', { id: first.id, result: false })
    await flushPromises()
    expect(endpointStatus()).toBe('syncing')
    socket.emit('payload', { id: retry.id, result: false })
    await flushPromises()
    expect(endpointStatus()).toBe('connected')
    expect(socket.listenerCount('payload')).toBe(0)

    connection.emit('status', 'syncing')
    await jest.advanceTimersByTimeAsync(15_000)
    expect(socket.listenerCount('payload')).toBe(1)
    store.toggleEndpoint('ethereum', chainId, 'rpc-1', false)
    chain.close(false)
    expect(socket.listenerCount('payload')).toBe(0)
    await jest.advanceTimersByTimeAsync(20_000)
    expect(socket.send).toHaveBeenCalledTimes(3)
  } finally {
    jest.useRealTimers()
    store.toggleEndpoint('ethereum', chainId, 'rpc-1', false)
    chain.close(false)
    store.setEndpointUrl('ethereum', chainId, 'rpc-1', optimismTarget)
    delete connection.connection
    connection.send = send
  }
})

it.each([
  ['enabled', { enabled: true, choices: {} }, [2.9015, 8.9075, 27.335]],
  ['disabled in settings', { enabled: true, choices: { prices: false } }, []],
  ['disabled by the master switch', { enabled: false, choices: {} }, []]
])(
  'keeps OP Stack gas prices available when USD prices are %s',
  async (_label, settings, expectedSamples) => {
    const { id: chainId, connection } = mockConnections[optimismTarget]
    const sendAsync = connection.sendAsync
    const oracleCalls = []
    const previousSettings = store('main.externalServices')
    const encodedL1Fee = '0x' + (10n ** 13n).toString(16).padStart(64, '0')
    connection.sendAsync = (payload, callback) => {
      if (payload.method !== 'eth_call') return sendAsync(payload, callback)
      oracleCalls.push(payload.params)
      callback(null, { result: encodedL1Fee })
    }
    block = { number: '0x01234567', baseFeePerGas: gweiToHex(1) }
    store.addSampleGasCosts('ethereum', chainId, [])
    store.setExternalServices(settings)

    try {
      await new Promise((resolve) => {
        observer = store.observer(() => {
          const gas = store('main.networksMeta.ethereum', chainId, 'gas')
          if (gas.price.levels.fast && gas.samples.length >= expectedSamples.length) resolve()
        })
        store.toggleEndpoint('ethereum', chainId, 'rpc-1', true)
      })

      const gas = store('main.networksMeta.ethereum', chainId, 'gas')
      expect(gas.price.levels.fast).toBe(intToHex(40_859_375_000))
      expect(gas.samples.map(({ estimates }) => estimates.high.cost.usd)).toEqual(expectedSamples)
      expect(oracleCalls).toEqual(
        expectedSamples.map(() => [expect.objectContaining({ to: GAS_PRICE_ORACLE_ADDRESS }), 'latest'])
      )
    } finally {
      connection.sendAsync = sendAsync
      store.setExternalServices(previousSettings)
    }
  }
)

it.each([
  ['older replies first', true],
  ['newer replies first', false]
])('publishes OP Stack samples in block order with %s', async (_label, olderFirst) => {
  const { id: chainId, connection } = mockConnections[optimismTarget]
  const sendAsync = connection.sendAsync
  const previousSettings = store('main.externalServices')
  const [first, second] = [
    { fee: 10n ** 13n, usd: [2.9015, 8.9075, 27.335] },
    { fee: 2n * 10n ** 13n, usd: [3.5245, 10.7625, 32.97] }
  ].map((batch) => ({ ...batch, replies: [], ready: Promise.withResolvers() }))
  const complete = async ({ fee, replies }) => {
    const result = '0x' + fee.toString(16).padStart(64, '0')
    replies.forEach((reply) => reply(null, { result }))
    await flushPromises()
  }
  const samples = () =>
    store('main.networksMeta.ethereum', chainId, 'gas.samples').map(
      ({ estimates }) => estimates.high.cost.usd
    )
  let activeBatch = first
  connection.sendAsync = (payload, callback) => {
    if (payload.method !== 'eth_call') return sendAsync(payload, callback)
    activeBatch.replies.push(callback)
    if (activeBatch.replies.length === 3) activeBatch.ready.resolve()
  }

  block = { number: '0x01234567', baseFeePerGas: gweiToHex(7) }
  store.addSampleGasCosts('ethereum', chainId, [])
  store.setExternalServices({ enabled: true, choices: {} })

  try {
    store.toggleEndpoint('ethereum', chainId, 'rpc-1', true)
    await first.ready.promise

    activeBatch = second
    block = { number: '0x01234568', baseFeePerGas: gweiToHex(15) }
    feeHistoryResponse = {
      baseFeePerGas: [20, 16, 17, 15, 15].map(gweiToHex),
      gasUsedRatio: [0.11, 0.8, 0.2, 0.5],
      oldestBlock: '0x1',
      reward: Array(4).fill([gweiToHex(32), gweiToHex(32)])
    }
    chains.connections.ethereum[chainId].active.blockMonitor.getLatestBlock()
    await second.ready.promise

    const [earlier, later] = olderFirst ? [first, second] : [second, first]
    await complete(earlier)
    expect(samples()).toEqual(earlier.usd)
    await complete(later)
    expect(samples()).toEqual(second.usd)
    expect(store('main.networksMeta.ethereum', chainId, 'blockHeight')).toBe(0x01234568)
  } finally {
    connection.sendAsync = sendAsync
    store.setExternalServices(previousSettings)
  }
})

it.each([
  ['fee history', 'eth_feeHistory', false],
  ['legacy gas prices', 'eth_gasPrice', false],
  ['fee history with a lower head', 'eth_feeHistory', true],
  ['legacy gas prices with a lower head', 'eth_gasPrice', true]
])('keeps %s and block height ordered when RPC replies overlap', async (_label, method, olderFirst) => {
  const { id: chainId, connection } = mockConnections[optimismTarget]
  const send = connection.send
  const previousSettings = store('main.externalServices')
  const legacy = method === 'eth_gasPrice'
  const heights = olderFirst ? [0x01234568, 0x01234567] : [0x01234567, 0x01234568]
  const expectedFast = legacy
    ? [gweiToHex(2), gweiToHex(12)]
    : [intToHex(40_859_375_000), intToHex(50_984_375_000)]
  const baseFees = [7, 15]
  const responses = legacy
    ? expectedFast
    : baseFees.map((baseFee) => ({
        baseFeePerGas: Array(5).fill(gweiToHex(baseFee)),
        gasUsedRatio: [0.11, 0.8, 0.2, 0.5],
        oldestBlock: '0x1',
        reward: Array(4).fill([gweiToHex(32), gweiToHex(32)])
      }))
  const pending = responses.map((response) => ({
    response,
    started: Promise.withResolvers(),
    result: Promise.withResolvers()
  }))
  let requestIndex = 0
  connection.send = (payload) => {
    if (legacy && payload.method === 'eth_feeHistory') {
      return Promise.reject(new Error('Fee history unavailable'))
    }
    if (payload.method !== method) return send(payload)
    const request = pending[requestIndex++]
    request.started.resolve()
    return request.result.promise
  }
  const complete = async (index) => {
    const { response, result } = pending[index]
    result.resolve(response)
    await flushPromises()
  }
  const expectPublished = (index) => {
    const { blockHeight, gas } = store('main.networksMeta.ethereum', chainId)
    expect(blockHeight).toBe(heights[index])
    expect(gas.price.levels.fast).toBe(expectedFast[index])
    if (legacy) expect(gas.price.fees).toBeNull()
    else expect(gas.price.fees.nextBaseFee).toBe(gweiToHex(baseFees[index]))
  }

  block = { number: intToHex(heights[0]), baseFeePerGas: gweiToHex(baseFees[0]) }
  store.setExternalServices({ enabled: true, choices: { prices: false } })

  try {
    store.toggleEndpoint('ethereum', chainId, 'rpc-1', true)
    await pending[0].started.promise

    block = { number: intToHex(heights[1]), baseFeePerGas: gweiToHex(baseFees[1]) }
    chains.connections.ethereum[chainId].active.blockMonitor.getLatestBlock()
    await pending[1].started.promise

    const [first, second] = olderFirst ? [0, 1] : [1, 0]
    await complete(first)
    expectPublished(first)
    await complete(second)
    expectPublished(1)
  } finally {
    connection.send = send
    store.setExternalServices(previousSettings)
  }
})
