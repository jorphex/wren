import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { describe, it } from 'node:test'
import { clearTimeout, setTimeout } from 'node:timers'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const compiled = '../../compiled/main/externalData/balances'
const logName = 'balance-worker.ndjson'
const account = '0x0000000000000000000000000000000000abcd01'
const chainId = 42_424_242
const credential = 'fixture-rpc-credential'
const balance = '0x123abcdef'

if (process.argv[2] === '--fixture') {
  const profile = process.env.FIXTURE_PROFILE
  const log = require('electron-log')
  log.transports.file.level = false
  log.transports.console.level = 'debug'
  require(`${compiled}/diagnostics`).configureBalanceDiagnostics(profile)

  // Exercise the compiled publisher, controller and forked worker with a disposable
  // store and a single allowed loopback RPC route.
  const chainModule = require.resolve('../../compiled/main/chains')
  require.cache[chainModule] = {
    exports: {
      connections: { ethereum: { [chainId]: {} } },
      send(payload, callback) {
        globalThis
          .fetch(`http://127.0.0.1:${process.env.FIXTURE_RPC_PORT}/${credential}`, {
            method: 'POST',
            body: JSON.stringify(payload)
          })
          .then((response) => response.json())
          .then(callback, (error) => callback({ error }))
      }
    }
  }

  const store = (key, address) => {
    if (key === 'main.accounts') return address === account
    if (key === 'main.balances' || key === 'main.tokens.known') return address ? [] : {}
  }
  store.setBalance = (_address, value) => process.send({ balance: value.balance })
  store.accountTokensUpdated = () => undefined
  const publisher = require(`${compiled}/index`).default(store)
  publisher.start()
  process.on('message', (message) => {
    if (message === 'scan') publisher.addNetworks(account, [chainId])
    if (message === 'stop') {
      publisher.stop()
      process.disconnect()
    }
  })
} else {
  describe('balance worker stall diagnostics (production timer intervals)', { concurrency: true }, () => {
    it(
      'identifies parent suspension without restarting the worker',
      { skip: process.platform === 'win32', timeout: 105_000 },
      async (t) => {
        const fixture = startFixture(t)
        const ready = await fixture.waitFor(({ type }) => type === 'worker-ready')
        const firstReply = await fixture.waitFor(({ type }) => type === 'heartbeat-reply', 25_000)
        fixture.child.kill('SIGSTOP')
        try {
          await delay(65_000)
          assert.equal(fixture.records().at(-1).at, firstReply.at)
        } finally {
          fixture.child.kill('SIGCONT')
        }
        const delayedCheck = await fixture.waitFor(
          (event) => event.type === 'heartbeat-check' && event.elapsedMs >= 60_000
        )
        const resumedReply = await fixture.waitFor(
          (event) => event.type === 'heartbeat-reply' && event.at > firstReply.at
        )
        assert.equal(delayedCheck.unanswered, 0)
        assert.equal(resumedReply.pid, ready.pid)
        assertHealthy(fixture.records())
        t.diagnostic(
          `Parent check gap ${delayedCheck.elapsedMs} ms, subsequent heartbeat reply from the original worker`
        )
      }
    )

    it(
      'identifies a frozen worker and preserves the publisher restart',
      { skip: process.platform === 'win32', timeout: 105_000 },
      async (t) => {
        const fixture = startFixture(t)
        const ready = await fixture.waitFor(({ type }) => type === 'worker-ready')
        let stillStopped = true
        process.kill(ready.pid, 'SIGSTOP')
        try {
          const closed = await fixture.waitFor(
            ({ type, pid }) => type === 'worker-closed' && pid === ready.pid,
            85_000
          )
          stillStopped = false
          assert.equal(closed.reason, 'missed-heartbeats')
          assert.equal(closed.signal, 'SIGKILL')
          const replacement = await fixture.waitFor(
            ({ type, pid }) => type === 'worker-ready' && pid !== ready.pid,
            10_000
          )
          const checks = fixture
            .records()
            .filter(({ type, pid }) => type === 'heartbeat-check' && pid === ready.pid)
          assert.deepEqual(
            checks.map(({ unanswered }) => unanswered),
            [0, 1, 2, 3]
          )
          assert.ok(checks.every(({ elapsedMs }) => elapsedMs >= 18_000 && elapsedMs < 30_000))
          assert.ok(
            !fixture.records().some(({ type, pid }) => type === 'heartbeat-reply' && pid === ready.pid)
          )
          assert.ok(!fixture.records().some(({ type }) => type.startsWith('rpc-')))
          t.diagnostic(
            `Four checks at ${checks.map(({ elapsedMs }) => elapsedMs).join(', ')} ms, SIGKILL, replacement ready ${Date.parse(replacement.at) - Date.parse(closed.at)} ms after close`
          )
        } finally {
          if (stillStopped) resumeWorker(ready.pid)
        }
      }
    )

    it('identifies a slow RPC while the worker responds to heartbeats', { timeout: 50_000 }, async (t) => {
      const received = []
      let release
      const server = createServer(async (request, response) => {
        let body = ''
        for await (const chunk of request) body += chunk
        received.push({ url: request.url, payload: JSON.parse(body) })
        if (received.length === 1) {
          release = () => response.end(JSON.stringify({ result: balance }))
        } else response.end(JSON.stringify({ result: balance }))
      })
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      t.after(() => {
        server.close()
        server.closeAllConnections()
      })
      const fixture = startFixture(t, server.address().port)
      const ready = await fixture.waitFor(({ type }) => type === 'worker-ready')
      await delay(12_000)
      fixture.child.send('scan')
      const nativeStarted = ({ type, command, stage }) =>
        type === 'scan-progress' && command === 'updateChainBalance' && stage === 'started'
      const started = await fixture.waitFor(nativeStarted)
      const reply = await fixture.waitFor(({ type }) => type === 'heartbeat-reply', 14_000)
      const timeout = await fixture.waitFor(({ type }) => type === 'rpc-parent-timeout')
      const settled = await fixture.waitFor(
        ({ type, command, scanId, stage }) =>
          type === 'scan-progress' &&
          command === started.command &&
          scanId === started.scanId &&
          stage === 'finished'
      )
      assert.ok(started.at < reply.at && reply.at < timeout.at)
      assert.ok(timeout.at <= settled.at)
      assert.equal(timeout.method, 'eth_getBalance')
      assert.ok(timeout.elapsedMs >= 11_900 && timeout.elapsedMs < 15_000)
      assert.equal(reply.pid, ready.pid)
      await waitFor(() => fixture.balances.length === 1)
      assert.deepEqual(fixture.balances, ['0x0'])
      assert.equal(received.length, 1)
      assert.equal(received[0].url, `/${credential}`)
      assert.deepEqual(received[0].payload.params, [account, 'latest'])
      release()
      await delay(200)
      assert.deepEqual(fixture.balances, ['0x0'])
      fixture.child.send('scan')
      await waitFor(() => fixture.balances.length === 2)
      assert.deepEqual(fixture.balances, ['0x0', balance])
      const records = fixture.records()
      assert.equal(records.filter(nativeStarted).length, 2)
      assert.ok(records.every(({ pid }) => pid === ready.pid))
      assert.ok(!records.some(({ type }) => type === 'rpc-worker-timeout' || type === 'rpc-queue-timeouts'))
      assertHealthy(records)
      for (const value of [account, credential, balance]) {
        assert.ok(!JSON.stringify(records).includes(value))
        assert.ok(!fixture.output().includes(value))
      }
      t.diagnostic(
        `Parent RPC deadline fired after ${timeout.elapsedMs} ms, with a heartbeat reply during the wait and a successful retry on the same PID`
      )
    })

    it('keeps only the current log and one bounded archive', async (t) => {
      const profile = disposableProfile(t)
      const { configureBalanceDiagnostics, recordBalanceDiagnostic } = require(`${compiled}/diagnostics`)
      configureBalanceDiagnostics(profile)
      const current = join(profile, 'logs', logName)
      const archive = join(profile, 'logs', 'balance-worker.old.ndjson')
      for (let end = 100; end <= 10_000; end += 100) {
        for (let pid = end - 99; pid <= end; pid++) {
          recordBalanceDiagnostic(pid, { type: 'heartbeat-check', elapsedMs: 20_000, unanswered: 0 })
        }
        await waitFor(() => readRecords(current).at(-1)?.pid === end)
      }
      const lines = readRecords(current)
      const oldLines = readRecords(archive)
      assert.equal(lines.at(-1).pid, 10_000)
      assert.equal(oldLines.at(-1).pid + 1, lines[0].pid)
      assert.ok(oldLines[0].pid > 1)
      for (const file of [current, archive]) {
        const stat = statSync(file)
        assert.ok(stat.size <= 256 * 1024)
        if (process.platform !== 'win32') assert.equal(stat.mode & 0o077, 0)
      }
      assert.deepEqual(readdirSync(join(profile, 'logs')).sort(), [
        'balance-worker.ndjson',
        'balance-worker.old.ndjson'
      ])

      for (let pid = 10_001; pid <= 11_000; pid++) {
        recordBalanceDiagnostic(pid, { type: 'heartbeat-check', elapsedMs: 20_000, unanswered: 0 })
      }
      await waitFor(() => readRecords(current).at(-1)?.pid === 11_000)
      const burst = [...readRecords(archive), ...readRecords(current)].filter(({ pid }) => pid > 10_000)
      assert.equal(burst.length, 129)
      assert.equal(burst.at(-1).pid, 11_000)
    })
  })
}

function disposableProfile(t) {
  const profile = mkdtempSync(join(tmpdir(), 'wren-balance-stalls-'))
  t.after(() => rmSync(profile, { recursive: true, force: true }))
  return profile
}

function readRecords(file) {
  try {
    // The last line can still be in flight while the fixture writes it.
    return readFileSync(file, 'utf8')
      .split('\n')
      .slice(0, -1)
      .map((line) => JSON.parse(line))
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

async function waitFor(find, timeout = 5_000) {
  const deadline = Date.now() + timeout
  do {
    const found = find()
    if (found) return found
    await delay(25)
  } while (Date.now() < deadline)
  throw new Error('Timed out waiting for fixture')
}

function startFixture(t, port) {
  const profile = mkdtempSync(join(tmpdir(), 'wren-balance-stalls-'))
  const child = fork(fileURLToPath(import.meta.url), ['--fixture'], {
    env: {
      NODE_ENV: 'test',
      LOG_WORKER: '1',
      HOME: profile,
      FIXTURE_PROFILE: profile,
      FIXTURE_RPC_PORT: port === undefined ? '' : String(port)
    },
    execArgv: [],
    silent: true
  })
  const exited = once(child, 'exit')
  let output = ''
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      output = (output + chunk).slice(-32_768)
    })
  }
  const balances = []
  child.on('message', ({ balance }) => balances.push(balance))
  t.after(async () => {
    if (child.connected) child.send('stop')
    const kill = setTimeout(() => child.kill('SIGKILL'), 2_000)
    try {
      await exited
    } finally {
      clearTimeout(kill)
      rmSync(profile, { recursive: true, force: true })
    }
  })
  const records = () => readRecords(join(profile, 'logs', logName))
  return {
    child,
    records,
    balances,
    output: () => output,
    waitFor: (predicate, timeout) => waitFor(() => records().find(predicate), timeout)
  }
}

function assertHealthy(records) {
  assert.ok(!records.some(({ type }) => type === 'worker-stopping' || type === 'worker-closed'))
  assert.equal(records.filter(({ type }) => type === 'worker-started').length, 1)
}

function resumeWorker(pid) {
  try {
    process.kill(pid, 'SIGCONT')
  } catch (error) {
    if (error.code !== 'ESRCH') throw error
  }
}
