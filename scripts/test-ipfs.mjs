import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { default: createIpfs } = require('../compiled/main/nebula/ipfs')
const cid = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3gue3ohqgs2a6ihz7ukwxh4ze'
const requests = []
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost')
  requests.push({ method: request.method, url, authorization: request.headers.authorization })
  const content = url.searchParams.get('arg') || url.pathname
  if (content.endsWith('/hang')) return
  if (content.endsWith('/body-hang')) {
    response.write('{')
    return
  }
  if (content.endsWith('/declared-large')) {
    response.writeHead(200, { 'content-length': '256' })
    response.end('x'.repeat(256))
    return
  }
  if (content.endsWith('/error')) {
    response.writeHead(500, { 'content-type': 'application/json' })
    response.end('{"Message":"not found"}')
  } else if (content.endsWith('/disconnect')) {
    response.write('partial')
    setImmediate(() => response.destroy())
  } else if (content.endsWith('/large')) {
    response.write('x'.repeat(256))
    response.end()
  } else {
    response.write('{"ok":')
    response.end('true}')
  }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const endpoint = `http://127.0.0.1:${server.address().port}`
try {
  for (const base of ['', '/api/v0/', '/custom/api']) {
    const ipfs = createIpfs(32, {
      env: { WREN_IPFS_API_URL: endpoint + base, WREN_IPFS_AUTH_TOKEN: 'fixture-token' },
      timeoutMs: 1000
    })
    assert.deepEqual(await ipfs.getJson(`/ipfs/${cid}/folder%20name/file.json`), { ok: true })
    const cat = requests.at(-1)
    const apiPath = base.replace(/\/$/, '') || '/api/v0'
    assert.equal(cat.method, 'POST')
    assert.equal(cat.url.pathname, `${apiPath}/cat`)
    assert.equal(cat.url.searchParams.get('arg'), `/ipfs/${cid}/folder name/file.json`)
    assert.equal(cat.authorization, `Basic ${Buffer.from('fixture-token:').toString('base64')}`)
    await assert.rejects(ipfs.getJson(`${cid}/large`), /exceeds 32 bytes/)
    await assert.rejects(ipfs.getJson(`${cid}/declared-large`), /exceeds 32 bytes/)
    await assert.rejects(ipfs.getJson(`${cid}/error`))
    await assert.rejects(ipfs.getJson(`${cid}/disconnect`))
    const previous = requests.length
    await assert.rejects(ipfs.getJson(`${cid}/%2e%2e/secret`), /Invalid IPFS path/)
    await assert.rejects(ipfs.getJson('invalid-cid'), /Invalid IPFS CID/)
    assert.equal(requests.length, previous)
  }
  const legacy = createIpfs(32, {
    env: { FRAME_IPFS_API_URL: endpoint, NEBULA_AUTH_TOKEN: 'legacy-token' }
  })
  assert.deepEqual(await legacy.getJson(cid), { ok: true })
  assert.equal(requests.at(-1).authorization, `Basic ${Buffer.from('legacy-token:').toString('base64')}`)

  const gateway = createIpfs(32, {
    env: { WREN_IPFS_GATEWAY_URL: `${endpoint}/content/` }
  })
  assert.deepEqual(await gateway.getJson(cid), { ok: true })
  assert.equal(requests.at(-1).method, 'GET')
  assert.equal(requests.at(-1).url.pathname, `/content/ipfs/${cid}`)
  assert.equal(requests.at(-1).authorization, undefined)
  const timeout = createIpfs(32, {
    env: { WREN_IPFS_API_URL: endpoint },
    timeoutMs: 50
  })
  await assert.rejects(timeout.getJson(`${cid}/hang`), /timed out after 50ms/)
  await assert.rejects(timeout.getJson(`${cid}/body-hang`), /timed out after 50ms/)
  assert.deepEqual(await timeout.getJson(cid), { ok: true })

  await mkdir('compiled', { recursive: true })
  await writeFile(
    path.resolve('compiled/ipfs-integration-report.json'),
    JSON.stringify(
      {
        transport: 'real loopback HTTP',
        requests: requests.length,
        passed: [
          'RPC paths and POST',
          'auth and legacy config',
          'gateway GET',
          'stream limits',
          'HTTP errors',
          'disconnect',
          'unsafe paths',
          'timeout and recovery'
        ]
      },
      null,
      2
    ) + '\n'
  )
  console.log('Verified IPFS RPC and gateway requests through a real HTTP server')
} finally {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
}
