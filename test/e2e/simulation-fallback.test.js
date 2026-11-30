import { once } from 'events'
import fs from 'fs'
import path from 'path'
import createRpcProvider from 'eth-provider'

import { simulateTransaction, simulateWalletCalls } from '../../main/transaction/simulation'
import { isBroadTokenAuthorityEffect } from '../../resources/domain/transaction/effects'
import { projectInspectorSimulation } from '../../main/inspector'
import traces from '../fixtures/simulation/geth-call-traces.json'
import { ACCOUNT, TARGET, createDappClient, startJsonRpcFixture } from './support/harness'

const HASH = `0x${'ab'.repeat(32)}`
const BLOCK = { hash: HASH, number: '0x123' }
const SELECTOR = { blockHash: HASH, requireCanonical: true }
const SECOND_TARGET = '0x3333333333333333333333333333333333333333'
const transaction = {
  chainId: '0x1237',
  from: ACCOUNT,
  to: TARGET,
  gasLimit: '0x7a120',
  value: '0x0',
  data: '0x'
}
const clone = (value) => JSON.parse(JSON.stringify(value))
const unsupported = { code: -32601, message: 'Method not found' }
const exercised = []

async function preview(options = {}) {
  const trace = clone(options.trace || traces.nested)
  const reviewedTransaction = { ...transaction, ...options.transaction }
  const fixture = await startJsonRpcFixture(async (payload) => {
    const { method, params } = payload
    if (options.handle) {
      const response = await options.handle(payload, reviewedTransaction)
      if (response) return response
    }
    if (method === 'net_version') return { result: String(Number(reviewedTransaction.chainId)) }
    if (method === 'eth_chainId') return { result: reviewedTransaction.chainId }
    if (method === 'eth_syncing') return { result: false }
    if (method === 'eth_getCode') return { result: '0x' }
    if (method === 'eth_simulateV1') return { error: options.simulateError || unsupported }
    if (method === 'eth_getBlockByNumber') return { result: BLOCK }
    if (method === 'eth_call') return { result: '0x' }
    if (method === 'debug_traceCall') {
      return { result: params[2].tracer === 'callTracer' ? trace : { pre: {}, post: {} } }
    }
    return { error: unsupported }
  })
  const client = createDappClient(fixture.url, 'https://simulation.example')
  const provider = options.useHttpProvider ? createRpcProvider(fixture.url) : undefined
  const send = (payload, callback) => {
    if (provider) {
      provider.sendAsync(payload, (error, result) => {
        callback(error ? { id: payload.id, jsonrpc: '2.0', error } : result)
      })
      return
    }
    client.request(payload.method, payload.params).then(
      (result) => callback({ id: payload.id, jsonrpc: '2.0', result }),
      (error) =>
        callback({
          id: payload.id,
          jsonrpc: '2.0',
          error: { code: error.code, message: error.message, data: error.data }
        })
    )
  }
  try {
    if (provider) await once(provider, 'connect', { signal: AbortSignal.timeout(2500) })
    const started = Date.now()
    const result = await (options.batch ? simulateWalletCalls : simulateTransaction)(
      options.batch ? [transaction, { ...transaction, to: SECOND_TARGET }] : reviewedTransaction,
      { send, timeoutMs: options.timeoutMs || 2000, onCoreResult: options.onCoreResult }
    )
    return { result, elapsed: Date.now() - started, requests: fixture.requests.map(({ payload }) => payload) }
  } finally {
    provider?.close()
    await fixture.close()
  }
}

afterEach(() => {
  exercised.push(expect.getState().currentTestName)
})

afterAll(() => {
  const directory = path.resolve('compiled')
  fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(
    path.join(directory, 'simulation-fallback-e2e.json'),
    JSON.stringify(
      {
        scope:
          'Production preview through isolated HTTP RPC; synthetic real-Geth trace fixtures; no broadcasts',
        fixtureImage: traces.image,
        casesExercised: exercised,
        outcome: 'Use the accompanying Jest result for pass/fail; this artifact records exercised cases.'
      },
      null,
      2
    ) + '\n'
  )
})

describe('ZKsync Era hash-only call tracing', () => {
  const request = { chainId: '0x144', data: '0x12345678' }
  const bootloader = '0x0000000000000000000000000000000000008001'
  const forwarder = '0x0000000000000000000000000000000000008009'
  const returnData = `0x${'0'.repeat(63)}1`
  const selectorError = {
    code: -32602,
    message: 'Invalid params',
    data: 'data did not match any variant of untagged enum BlockId'
  }
  const makeFrame = (from, to, calls = []) => ({
    type: 'call',
    from,
    to,
    value: '0x0',
    gas: transaction.gasLimit,
    gasUsed: '0x5208',
    input: request.data,
    output: returnData,
    calls,
    error: null,
    revertReason: null
  })
  const scenario = (breakTrace, { header = BLOCK, useHttpProvider = false, error = selectorError } = {}) => {
    const delegate = { ...makeFrame(ACCOUNT, SECOND_TARGET), type: 'delegateCall' }
    const application = makeFrame(ACCOUNT, TARGET, [delegate])
    const route = makeFrame(ACCOUNT, forwarder, [application])
    const root = makeFrame(`0x${'0'.repeat(40)}`, bootloader, [makeFrame(bootloader, SECOND_TARGET), route])
    breakTrace?.({ root, route, application })
    return preview({
      transaction: request,
      useHttpProvider,
      handle({ method, params }) {
        if (method === 'eth_getBlockByNumber' && params[0] === BLOCK.number) return { result: header }
        if (method === 'eth_call') return { result: returnData }
        if (method === 'debug_traceCall') {
          return params[1] === HASH ? { result: root } : { error }
        }
      }
    })
  }

  it.each([false, true])(
    'shows only the reviewed application trace at the canonical execution block (production HTTP: %s)',
    async (useHttpProvider) => {
      const { result, requests } = await scenario(undefined, { useHttpProvider })
      expect(result).toMatchObject({
        status: 'succeeded',
        source: 'eth_call',
        executionBlock: BLOCK,
        returnDataKind: 'abi-bool-true',
        advancedChecks: { status: 'partly-unavailable' },
        callTrace: { calls: [{ type: 'DELEGATECALL', to: SECOND_TARGET }] }
      })
      expect(result).not.toHaveProperty('fallbackReturnData')
      expect(result).not.toHaveProperty('effectsEvidence')
      expect(result).not.toHaveProperty('effects')
      const execution = requests.find(({ method }) => method === 'eth_call')
      const trace = requests.find(({ method, params }) => method === 'debug_traceCall' && params[1] === HASH)
      expect(execution.params[1]).toEqual(SELECTOR)
      expect(trace.params[0]).toEqual(execution.params[0])
      expect(trace.params[2].tracerConfig.withLog).toBe(false)
      expect(requests.filter(({ method }) => method === 'eth_getBlockByNumber').at(-1)).toMatchObject({
        params: [BLOCK.number, false]
      })
    }
  )

  it('does not retry a different detailed invalid-parameter error', async () => {
    const { result, requests } = await scenario(undefined, {
      error: { ...selectorError, data: 'invalid call fields' }
    })
    expect(result.status).toBe('succeeded')
    expect(result).not.toHaveProperty('callTrace')
    expect(requests.some(({ method, params }) => method === 'debug_traceCall' && params[1] === HASH)).toBe(
      false
    )
  })

  it.each([
    ['bootloader gas mismatch', ({ root }) => (root.gas = '0x12345')],
    ['different destination', ({ application }) => (application.to = SECOND_TARGET)],
    ['different sender', ({ application }) => (application.from = SECOND_TARGET)],
    ['different calldata', ({ application }) => (application.input = '0x12345679')],
    ['different value', ({ application }) => (application.value = '0x1')],
    ['different output', ({ application }) => (application.output = '0x')],
    ['reverted wrapper', ({ route }) => (route.error = 'failed')],
    ['ambiguous application', ({ route, application }) => route.calls.push(application)]
  ])('keeps basic execution and rejects %s', async (_name, change) => {
    const { result } = await scenario(change)
    expect(result).toMatchObject({ status: 'succeeded', source: 'eth_call' })
    expect(result).not.toHaveProperty('callTrace')
  })

  it('discards a matched trace when canonicality changes', async () => {
    const { result, requests } = await scenario(undefined, {
      header: { ...BLOCK, hash: `0x${'cd'.repeat(32)}` }
    })
    expect(result.status).toBe('succeeded')
    expect(result).not.toHaveProperty('callTrace')
    expect(requests.filter(({ method }) => method === 'eth_call')).toHaveLength(1)
  })
})

describe.each([
  ['Avalanche C', '0xa86a', false],
  ['ZKsync Era', '0x144', true]
])('%s fallback snapshot', (_network, chainId, prefetchesHeader) => {
  it('uses the expected header ordering and binds execution to the returned block', async () => {
    const headerRequested = Promise.withResolvers()
    let snapshotStarted
    const { result, requests } = await preview({
      transaction: { chainId },
      useHttpProvider: true,
      async handle({ method }) {
        if (method === 'eth_getBlockByNumber') {
          headerRequested.resolve(true)
          return { result: BLOCK }
        }
        if (method === 'eth_simulateV1') {
          let timer
          const serial = new Promise((resolve) => (timer = setTimeout(resolve, 300, false)))
          snapshotStarted = await Promise.race([headerRequested.promise, serial])
          clearTimeout(timer)
          return { error: unsupported }
        }
        if (method === 'debug_traceCall') return { error: unsupported }
      }
    })
    expect(snapshotStarted).toBe(prefetchesHeader)
    expect(result).toMatchObject({
      status: 'succeeded',
      source: 'eth_call',
      executionBlock: BLOCK,
      advancedChecks: { status: 'partly-unavailable' }
    })
    expect(result).not.toHaveProperty('effects')
    expect(requests.filter(({ method }) => method === 'eth_getBlockByNumber')).toHaveLength(1)
    expect(requests.filter(({ method }) => method === 'eth_call')).toEqual([
      expect.objectContaining({ params: [expect.objectContaining({ from: ACCOUNT, to: TARGET }), SELECTOR] })
    ])
  })

  it('retains canonical trace events from a configured RPC that supplies them', async () => {
    const { result } = await preview({ transaction: { chainId } })
    expect(result.effects?.map(({ amount }) => amount)).toEqual(['7', '9', '11'])
    expect(result.effectsEvidence).toEqual({
      source: 'debug_traceCall',
      blockHash: HASH,
      blockNumber: BLOCK.number
    })
  })

  it.each([
    [
      'succeeded',
      { result: [{ calls: [{ status: '0x1', gasUsed: '0x5208', returnData: '0x', logs: [] }] }] }
    ],
    ['failed', { error: { code: -32005, message: 'Rate limit exceeded' } }]
  ])('keeps a primary %s result independent of the header', async (status, simulationReply) => {
    const corePublished = Promise.withResolvers()
    let headerFinished = false
    let headerFinishedAtCore
    const { result, requests } = await preview({
      transaction: { chainId },
      onCoreResult() {
        headerFinishedAtCore = headerFinished
        corePublished.resolve()
      },
      async handle({ method }) {
        if (method === 'eth_simulateV1') return simulationReply
        if (method === 'eth_getBlockByNumber') {
          let timer
          const delayed = new Promise((resolve) => (timer = setTimeout(resolve, 500)))
          await Promise.race([corePublished.promise, delayed])
          clearTimeout(timer)
          headerFinished = true
          return { result: BLOCK }
        }
      }
    })
    expect(headerFinishedAtCore).toBe(false)
    expect(result).toMatchObject({ source: 'eth_simulateV1', status })
    expect(result).not.toHaveProperty('executionBlock')
    expect(requests.some(({ method }) => method === 'eth_call')).toBe(false)
    expect(
      requests.filter(({ method }) => method === 'debug_traceCall').map(({ params }) => params[1])
    ).toEqual(status === 'succeeded' ? ['latest', 'latest'] : [])
  })
})

describe('single-transaction preview across RPC capabilities', () => {
  it.each([
    [-32601, 'Unsupported'],
    [-32004, 'Unsupported'],
    [-32002, 'the resource eth_simulateV1 is not available.'],
    [-32000, 'the method eth_simulateV1 does not exist/is not available'],
    [-32600, 'Unsupported method: eth_simulateV1']
  ])('falls back for explicit unsupported method (%s)', async (code, message) => {
    const { result, requests } = await preview({ simulateError: { code, message } })
    expect(result.status).toBe('succeeded')
    expect(result.source).toBe('eth_call')
    expect(result.effects?.map(({ amount }) => amount)).toEqual(['7', '9', '11'])
    expect(result.effectsEvidence).toEqual({
      source: 'debug_traceCall',
      blockHash: HASH,
      blockNumber: BLOCK.number
    })
    expect(projectInspectorSimulation(result).effectsEvidence).toEqual(result.effectsEvidence)
    const executions = requests.filter(({ method }) => method === 'eth_call' || method === 'debug_traceCall')
    expect(executions).toHaveLength(3)
    for (const request of executions) expect(request.params[1]).toEqual(SELECTOR)
    expect(executions[0].params[0]).toEqual({
      from: ACCOUNT,
      to: TARGET,
      gas: '0x7a120',
      value: '0x0',
      data: '0x'
    })
    expect(executions.slice(1).map(({ params }) => params[0])).toEqual([
      executions[0].params[0],
      executions[0].params[0]
    ])
    expect(
      requests.find(({ method, params }) => method === 'debug_traceCall' && params[2].tracer === 'callTracer')
        .params[2].tracerConfig.withLog
    ).toBe(true)
  })

  it('traces the same calldata, gas, and access list if the caller edits the request during execution', async () => {
    const key = `0x${'01'.repeat(32)}`
    const { requests, result } = await preview({
      transaction: { accessList: [{ address: TARGET, storageKeys: [key] }] },
      handle({ method }, mutableTransaction) {
        if (method !== 'eth_call') return
        mutableTransaction.data = '0x12345678'
        mutableTransaction.gasLimit = '0x5208'
        mutableTransaction.accessList[0].storageKeys[0] = `0x${'02'.repeat(32)}`
      }
    })
    const executions = requests.filter(({ method }) => ['eth_call', 'debug_traceCall'].includes(method))
    expect(executions).toHaveLength(3)
    for (const { params } of executions) {
      expect(params[0]).toMatchObject({
        data: transaction.data,
        gas: transaction.gasLimit,
        accessList: [{ address: TARGET, storageKeys: [key] }]
      })
    }
    expect(result.effectsEvidence).toMatchObject({ blockHash: HASH })
  })

  it.each([
    [3, 'execution reverted', 'reverted'],
    [-32005, 'Rate limit exceeded', 'failed'],
    [-32602, 'Invalid params', 'failed'],
    [-32000, 'Method eth_simulateV1 failed: upstream unavailable', 'failed'],
    [-32603, 'Internal error', 'failed']
  ])('does not hide execution or provider errors (%s)', async (code, message, status) => {
    const { result, requests } = await preview({ simulateError: { code, message } })
    expect(result).toMatchObject({ status, source: 'eth_simulateV1', reason: message })
    expect(requests.filter(({ method }) => method !== 'eth_getCode').map(({ method }) => method)).toEqual([
      'eth_simulateV1'
    ])
  })

  it('keeps basic execution when headers or block-hash selectors are unsupported', async () => {
    for (const headerUnsupported of [true, false]) {
      const { result, requests } = await preview({
        handle: ({ method, params }) => {
          if (headerUnsupported && method === 'eth_getBlockByNumber') return { error: unsupported }
          if (!headerUnsupported && method === 'eth_call' && typeof params[1] === 'object') {
            return {
              error: {
                code: -32602,
                message: 'invalid argument 1: json: cannot unmarshal object into Go value of type string'
              }
            }
          }
        }
      })
      expect(result).toMatchObject({
        status: 'succeeded',
        source: 'eth_call',
        advancedChecks: { status: 'partly-unavailable' }
      })
      expect(result.effectsEvidence).toBeUndefined()
      expect(requests.filter(({ method }) => method === 'debug_traceCall')).toHaveLength(0)
      expect(result.accountCodeEvidence).toMatchObject({
        source: 'configured-rpc',
        sender: { account: ACCOUNT, status: 'no-code' },
        targets: [{ account: TARGET, status: 'no-code', callIndexes: [0] }]
      })
      expect(requests.filter(({ method }) => method === 'eth_call').at(-1).params).toEqual([
        {
          from: ACCOUNT,
          to: TARGET,
          gas: transaction.gasLimit,
          value: transaction.value,
          data: transaction.data
        },
        'latest'
      ])
    }
  })

  it('does not retry latest after a reorg or a genuine pinned-call failure', async () => {
    for (const error of [
      { code: -32000, message: 'hash is not currently canonical' },
      { code: 3, message: 'execution reverted' }
    ]) {
      const { result, requests } = await preview({
        handle: ({ method }) => (method === 'eth_call' ? { error } : undefined)
      })
      expect(result.status).not.toBe('succeeded')
      expect(result.effects).toBeUndefined()
      expect(requests.filter(({ method }) => method === 'eth_call')).toHaveLength(1)
    }
  })

  it('does not attach trace events when the reviewed call has no explicit gas limit', async () => {
    const { result } = await preview({ transaction: { gasLimit: undefined } })
    expect(result.status).toBe('succeeded')
    expect(result.effectsEvidence).toBeUndefined()
    expect(result.advancedChecks.status).toBe('partly-unavailable')
  })

  it('keeps creation events unavailable when eth_call cannot bind the reviewed creation nonce', async () => {
    const trace = { ...clone(traces.nested), type: 'CREATE' }
    const { result } = await preview({ transaction: { to: undefined, nonce: '0x7' }, trace })
    expect(result.status).toBe('succeeded')
    expect(result.effectsEvidence).toBeUndefined()
    expect(result.advancedChecks.status).toBe('partly-unavailable')
  })

  it('preserves reviewed calldata, fees, gas and access list in every fallback execution', async () => {
    const tx = {
      data: '0x12345678',
      value: '0x7',
      maxFeePerGas: '0x12',
      maxPriorityFeePerGas: '0x2',
      accessList: [{ address: TARGET, storageKeys: [`0x${'0'.repeat(64)}`] }]
    }
    const trace = { ...clone(traces.nested), input: tx.data, value: tx.value }
    const { result, requests } = await preview({ transaction: tx, trace })
    expect(result.effects).toHaveLength(3)
    const calls = requests.filter(({ method }) => ['eth_call', 'debug_traceCall'].includes(method))
    for (const { params } of calls) expect(params[0]).toMatchObject({ ...tx, gas: transaction.gasLimit })
  })

  it('keeps root logs and excludes reverted ancestors while preserving delegate-call emitters', async () => {
    const childRevert = clone(traces.childRevert)
    childRevert.calls[0].logs = clone(traces.nested.calls[0].logs)
    childRevert.calls[0].calls = [clone(traces.delegate.calls[0])]
    const rootOnly = { ...clone(traces.nested), calls: [] }
    rootOnly.logs = [rootOnly.logs[0]]
    for (const [trace, amounts, emitters] of [
      [childRevert, ['7', '11'], [TARGET, TARGET]],
      [traces.delegate, ['9'], [TARGET]],
      [rootOnly, ['7'], [TARGET]]
    ]) {
      const { result } = await preview({ trace })
      expect(result.effects.map(({ amount }) => amount)).toEqual(amounts)
      expect(result.effects.map(({ token }) => token)).toEqual(emitters)
    }
  })

  it('reconstructs event order from child positions on clients without global log indices', async () => {
    const trace = clone(traces.nested)
    delete trace.logs[0].index
    delete trace.logs[1].index
    delete trace.calls[0].logs[0].index
    const { result } = await preview({ trace })
    expect(result.effects?.map(({ amount }) => amount)).toEqual(['7', '9', '11'])
    expect(result.effectsEvidence?.source).toBe('debug_traceCall')
    expect(result.effectsTruncated).toBeUndefined()
  })

  it.each(['missing-position', 'out-of-range-position', 'reversed-positions'])(
    'rejects ambiguous position-only trace ordering: %s',
    async (kind) => {
      const trace = clone(traces.nested)
      for (const log of [...trace.logs, ...trace.calls[0].logs]) delete log.index
      if (kind === 'missing-position') delete trace.calls[0].logs[0].position
      if (kind === 'out-of-range-position') trace.logs[1].position = '0x2'
      if (kind === 'reversed-positions') {
        trace.logs[0].position = '0x1'
        trace.logs[1].position = '0x0'
      }
      const { result } = await preview({ trace })
      expect(result.effectsEvidence).toBeUndefined()
      expect(result.advancedChecks.status).toBe('partly-unavailable')
    }
  )

  it.each([
    'root-revert',
    'wrong-sender',
    'wrong-gas',
    'wrong-input',
    'wrong-emitter',
    'duplicate-index',
    'missing-index',
    'malformed-data',
    'no-logs'
  ])('keeps unusable trace events out of the preview: %s', async (kind) => {
    const trace = clone(traces.nested)
    if (kind === 'root-revert') trace.error = 'execution reverted'
    if (kind === 'wrong-sender') trace.from = TARGET
    if (kind === 'wrong-gas') trace.gas = '0x5208'
    if (kind === 'wrong-input') trace.input = '0x1234'
    if (kind === 'wrong-emitter') trace.logs[0].address = ACCOUNT
    if (kind === 'duplicate-index') trace.calls[0].logs[0].index = '0x0'
    if (kind === 'missing-index') delete trace.calls[0].logs[0].index
    if (kind === 'malformed-data') trace.logs[0].data = '0xzz'
    if (kind === 'no-logs') {
      delete trace.logs
      delete trace.calls[0].logs
    }
    const { result } = await preview({ trace })
    expect(result.status).toBe('succeeded')
    expect(result.effects).toBeUndefined()
    expect(result.effectsEvidence).toBeUndefined()
    expect(result.advancedChecks.status).toBe('partly-unavailable')
  })

  it('bounds logs and marks partial effects without losing broad approval evidence', async () => {
    const trace = clone(traces.nested)
    trace.calls = []
    trace.logs = Array.from({ length: 270 }, (_, index) => ({
      ...clone(trace.logs[0]),
      index: `0x${index.toString(16)}`,
      position: '0x0'
    }))
    trace.logs[0].topics[0] = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925'
    trace.logs[0].data = `0x${'f'.repeat(64)}`
    const { result } = await preview({ trace })
    expect(result.effectsTruncated).toBe(true)
    expect(result.effects.length).toBeLessThanOrEqual(100)
    expect(result.effects.some((effect) => isBroadTokenAuthorityEffect(effect, ACCOUNT))).toBe(true)
  })

  it('retains the shared deadline and publishes core execution before optional traces finish', async () => {
    const core = []
    const { result, elapsed } = await preview({
      timeoutMs: 250,
      onCoreResult: (value) => core.push(value),
      handle: async ({ method }) => {
        if (method === 'debug_traceCall') {
          await new Promise((resolve) => setTimeout(resolve, 450))
          return { error: unsupported }
        }
      }
    })
    expect(elapsed).toBeLessThan(1100)
    expect(core).toHaveLength(1)
    expect(core[0]).toMatchObject({ status: 'succeeded', advancedChecks: { status: 'pending' } })
    expect(result).toMatchObject({ status: 'succeeded', advancedChecks: { status: 'partly-unavailable' } })
    expect(result.effectsEvidence).toBeUndefined()
  })

  it('preserves primary simulation effects instead of merging trace logs', async () => {
    const { result, requests } = await preview({
      handle: ({ method }) =>
        method === 'eth_simulateV1'
          ? {
              result: [
                {
                  calls: [
                    { status: '0x1', gasUsed: '0x5208', returnData: '0x', logs: [traces.nested.logs[0]] }
                  ]
                }
              ]
            }
          : undefined
    })
    expect(result.source).toBe('eth_simulateV1')
    expect(result.effects.map(({ amount }) => amount)).toEqual(['7'])
    expect(result.effectsEvidence).toBeUndefined()
    expect(requests.some(({ method }) => method === 'eth_getBlockByNumber')).toBe(false)
  })

  it('does not replace stateful Wallet Calls with independent eth_calls', async () => {
    const { result, requests } = await preview({ batch: true })
    expect(result).toMatchObject({
      status: 'unavailable',
      source: 'eth_simulateV1',
      reason: 'Configured RPC does not support stateful wallet call simulation',
      calls: [],
      accountCodeEvidence: {
        sender: { account: ACCOUNT, status: 'no-code' },
        targets: [
          { account: TARGET, status: 'no-code', callIndexes: [0] },
          { account: SECOND_TARGET, status: 'no-code', callIndexes: [1] }
        ]
      }
    })
    expect(requests.filter(({ method }) => method !== 'eth_getCode').map(({ method }) => method)).toEqual([
      'eth_simulateV1'
    ])
  })
})
