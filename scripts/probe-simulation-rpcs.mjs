import { performance } from 'node:perf_hooks'

const networks = [
  {
    name: 'Avalanche C',
    chainId: '0xa86a',
    url: 'https://api.avax.network/ext/bc/C/rpc',
    token: '0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e'
  },
  {
    name: 'ZKsync Era',
    chainId: '0x144',
    url: 'https://mainnet.era.zksync.io',
    token: '0x5aea5775959fbc2557cc8789bc1bf90a239d9a91'
  }
]
const from = '0x1111111111111111111111111111111111111111'
const recipient = '2222222222222222222222222222222222222222'.padStart(64, '0')
const uint = (n) => n.toString(16).padStart(64, '0')

async function probe(network) {
  let id = 0
  const probes = {}
  async function rpc(label, method, params) {
    const request = { jsonrpc: '2.0', id: ++id, method, params }
    const start = performance.now()
    let response
    try {
      const http = await fetch(network.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(6500)
      })
      response = await http.json()
    } catch (error) {
      response = { transportError: error.message }
    }
    if (method === 'eth_getBlockByNumber' && response.result) {
      const { hash, number } = response.result
      response.result = { hash, number }
    }
    probes[label] = { request, response, ms: Math.round(performance.now() - start) }
    return response.result
  }

  if ((await rpc('chainId', 'eth_chainId', [])) !== network.chainId) return { ...network, probes }
  const block = await rpc('snapshot', 'eth_getBlockByNumber', ['latest', false])
  if (!block?.hash) return { ...network, probes }
  const selector = { blockHash: block.hash, requireCanonical: true }
  const approval = {
    from,
    to: network.token,
    gas: '0x7a120',
    value: '0x0',
    data: '0x095ea7b3' + recipient + uint(7)
  }
  const transfer = { ...approval, data: '0xa9059cbb' + recipient + uint(0) }
  const revert = { ...approval, data: '0xa9059cbb' + recipient + uint(2n ** 254n) }
  const trace = (tracer, tracerConfig) => ({ tracer, tracerConfig, timeout: '3s' })
  const withLogs = trace('callTracer', { onlyTopCall: false, withLog: true })
  const calls = {
    callApproval: ['eth_call', [approval, selector]],
    callTransfer: ['eth_call', [transfer, selector]],
    callRevert: ['eth_call', [revert, selector]],
    simulate: ['eth_simulateV1', [{ blockStateCalls: [{ calls: [approval] }], validation: false }, 'latest']],
    callDetailed: ['eth_callDetailed', [approval, selector]],
    traceObject: ['debug_traceCall', [approval, selector, withLogs]],
    traceApproval: ['debug_traceCall', [approval, block.hash, withLogs]],
    traceTransfer: ['debug_traceCall', [transfer, block.hash, withLogs]],
    traceRevert: ['debug_traceCall', [revert, block.hash, withLogs]],
    prestate: ['debug_traceCall', [approval, block.hash, trace('prestateTracer', { diffMode: true })]],
    opcode: ['debug_traceCall', [approval, block.hash, {}]],
    flat: [
      'debug_traceCall',
      [approval, block.hash, trace('flatCallTracer', { onlyTopCall: false, withLog: true })]
    ],
    traceCall: ['trace_call', [approval, ['trace', 'stateDiff'], selector]],
    traceCallMany: ['trace_callMany', [[[approval, ['trace', 'stateDiff']]], selector]]
  }
  const entries = Object.entries(calls)
  for (let i = 0; i < entries.length; i += 4) {
    await Promise.all(entries.slice(i, i + 4).map(([label, [method, params]]) => rpc(label, method, params)))
  }
  await rpc('canonicalAfter', 'eth_getBlockByNumber', [block.number, false])
  return { ...network, probes }
}

const results = await Promise.all(networks.map(probe))
console.log(JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2))
