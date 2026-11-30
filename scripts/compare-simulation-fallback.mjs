import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import createRpcProvider from 'eth-provider'

const [transcript, baseline, candidate, mode] = process.argv.slice(2)
if (!transcript || !baseline || !candidate || (mode && mode !== '--live')) {
  throw new Error(
    'Usage: compare-simulation-fallback.mjs TRANSCRIPT BASELINE_COMPILED CANDIDATE_COMPILED [--live]'
  )
}
const require = createRequire(import.meta.url)
const builds = { baseline, candidate }
for (const [label, directory] of Object.entries(builds)) {
  builds[label] = require(path.resolve(directory, 'main/transaction/simulation.js')).simulateTransaction
}
const { results } = JSON.parse(readFileSync(transcript, 'utf8'))
const roundTripMs = 120
const repetitions = 7

function replayReply({ probes, chainId }, { method, params }) {
  switch (method) {
    case 'net_version':
      return { result: String(Number(chainId)) }
    case 'eth_chainId':
      return { result: chainId }
    case 'eth_syncing':
      return { result: false }
    case 'eth_getCode':
      return { result: '0x' }
    case 'eth_getBlockByNumber':
      return (params[0] === 'latest' ? probes.snapshot : probes.canonicalAfter).response
    case 'eth_simulateV1':
      return probes.simulate.response
    case 'eth_call':
      return params[0].data === probes.callApproval.request.params[0].data
        ? probes.callApproval.response
        : { result: `0x${'0'.repeat(64)}` }
    case 'debug_traceCall':
      return (typeof params[1] === 'object' ? probes.traceObject : probes.traceApproval).response
    default:
      return { error: { code: -32601, message: 'Method not found' } }
  }
}

async function startReplay(network) {
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const request = JSON.parse(body)
    const { result, error } = replayReply(network, request)
    await wait(roundTripMs)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ jsonrpc: '2.0', id: request.id, result, error }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server
}

async function measure(simulateTransaction, provider, chainId, reviewedCall) {
  const { gas, ...fields } = reviewedCall
  const transaction = { ...fields, chainId, gasLimit: gas }
  const methods = []
  const start = performance.now()
  let coreMs
  const result = await simulateTransaction(transaction, {
    send(payload, callback, targetChain) {
      assert.equal(targetChain.id, Number(chainId))
      methods.push(payload.method)
      provider.sendAsync(payload, (error, response) => {
        callback(error ? { id: payload.id, jsonrpc: '2.0', error } : response)
      })
    },
    onCoreResult() {
      coreMs = Math.round(performance.now() - start)
    }
  })
  const settledMs = Math.round(performance.now() - start)
  assert.ok(coreMs !== undefined)
  assert.equal(result.source, 'eth_call')
  assert.equal(result.status, 'succeeded')
  assert.ok(result.executionBlock)
  assert.equal(result.advancedChecks?.status, 'partly-unavailable')
  assert.equal(result.effects, undefined)
  assert.equal(result.effectsEvidence, undefined)
  return { coreMs, settledMs, methods, block: result.executionBlock, callTrace: Boolean(result.callTrace) }
}

const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
const networks = []
for (const network of results) {
  const server = mode ? undefined : await startReplay(network)
  const provider = createRpcProvider(server ? `http://127.0.0.1:${server.address().port}` : network.url)
  try {
    await once(provider, 'connect', { signal: AbortSignal.timeout(8000) })
    const samples = { baseline: [], candidate: [] }
    for (let i = 0; i < repetitions; i++) {
      for (const label of i % 2 ? ['candidate', 'baseline'] : ['baseline', 'candidate']) {
        const sample = await measure(
          builds[label],
          provider,
          network.chainId,
          network.probes.callApproval.request.params[0]
        )
        assert.equal(sample.callTrace, network.chainId === '0x144')
        samples[label].push(sample)
      }
    }
    const medians = Object.fromEntries(
      Object.entries(samples).map(([label, runs]) => [
        label,
        {
          coreMs: median(runs.map((run) => run.coreMs)),
          settledMs: median(runs.map((run) => run.settledMs))
        }
      ])
    )
    networks.push({ name: network.name, medians, samples })
  } finally {
    provider.close()
    if (server) await new Promise((resolve) => server.close(resolve))
  }
}
console.log(
  JSON.stringify({ mode: mode ? 'live' : 'replay', ...(mode ? {} : { roundTripMs }), networks }, null, 2)
)
