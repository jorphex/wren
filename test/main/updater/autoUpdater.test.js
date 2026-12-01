import { once } from 'node:events'
import { createServer } from 'node:http'
import { CancellationToken } from 'electron-updater'
import AutoUpdater from '../../../main/updater/autoUpdater'

jest.mock('electron', () => ({
  session: {
    fromPartition: () => ({ webRequest: { onBeforeRequest() {} }, resolveProxy: async () => 'DIRECT' })
  }
}))

jest.mock('electron-updater', () => {
  const { AppImageUpdater, CancellationToken } = jest.requireActual('electron-updater')
  const { ElectronHttpExecutor } = require('electron-updater/out/electronHttpExecutor')
  return {
    AppImageUpdater: class extends AppImageUpdater {
      constructor() {
        super(undefined, { version: '0.1.14' })
        this.httpExecutor = new ElectronHttpExecutor()
      }
    },
    CancellationToken
  }
})

jest.mock('../../../main/externalServices', () => ({ externalAllowed: () => true }))

function createUpdater() {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { ...platform, value: 'linux' })
  try {
    const updater = new AutoUpdater()
    updater.electronAutoUpdater.logger = null
    return updater
  } finally {
    Object.defineProperty(process, 'platform', platform)
  }
}

it('cancels only the closed updater’s metadata requests', async () => {
  jest.useRealTimers()
  const server = createServer((request, response) => {
    if (request.url === '/stalled') {
      response.write('partial')
    } else if (request.url === '/missing') {
      response.writeHead(404)
      response.write('partial')
    } else if (request.url === '/current') {
      response.writeHead(302, { Location: `http://127.0.0.1:${server.address().port}/metadata` })
      response.write('partial')
    } else {
      response.end('metadata')
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const first = createUpdater()
  const replacement = createUpdater()
  const metadata = (wrapper, path, token) =>
    wrapper.electronAutoUpdater.httpExecutor.request(
      { protocol: 'http:', hostname: '127.0.0.1', port: server.address().port, path },
      token
    )
  try {
    const seen = once(server, 'request', { signal: AbortSignal.timeout(1500) })
    const pending = metadata(first, '/stalled')
    const [request] = await seen
    const peerClosed = once(request.socket, 'close', { signal: AbortSignal.timeout(1500) }).catch((error) => {
      if (error.code !== 'ECONNRESET') throw error
    })
    const rejection = expect(pending).rejects.toThrow('cancelled')
    first.close()
    await Promise.all([rejection, peerClosed])

    await expect(metadata(first, '/late')).rejects.toThrow('cancelled')
    await expect(metadata(replacement, '/current')).resolves.toBe('metadata')

    const missingRequest = once(server, 'request', { signal: AbortSignal.timeout(1500) })
    const failure = expect(metadata(replacement, '/missing')).rejects.toMatchObject({ statusCode: 404 })
    const [missing] = await missingRequest
    await Promise.all([failure, once(missing.socket, 'close', { signal: AbortSignal.timeout(1500) })])

    const sdkToken = new CancellationToken()
    sdkToken.cancel()
    await expect(metadata(replacement, '/cancelled', sdkToken)).rejects.toThrow('cancelled')
  } finally {
    first.close()
    replacement.close()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    jest.useFakeTimers()
  }
})
