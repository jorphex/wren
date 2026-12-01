import { BrowserProvider, FetchRequest, makeError } from 'ethers'

import type { Eip1193Provider } from 'ethers'

type EthereumProvider = {
  connected?: boolean
  request: (payload: { method: string }) => Promise<string>
  once: (event: string, handler: () => void) => void
}

type Resolver = {
  getAddress: () => Promise<string | null>
}

type Web3Provider = {
  getResolver: (name: string) => Promise<Resolver | null>
  lookupAddress: (address: string) => Promise<string | null>
}

function waitForProvider(provider: EthereumProvider, timeout = 10_000) {
  if (provider.connected) {
    return provider.request({ method: 'eth_chainId' })
  }

  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Ethereum provider is not connected')), timeout)

    provider.once('connect', () => {
      clearTimeout(timer)
      provider.request({ method: 'eth_chainId' }).then(resolve, reject)
    })
  })
}

async function withTimeout<T>(operation: Promise<T>, milliseconds: number) {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('ENS resolve timed out')), milliseconds)
  })

  try {
    return await Promise.race([operation, timeout])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export function createEnsRpcProvider(provider: Eip1193Provider, requestSignal?: () => AbortSignal) {
  const rpcProvider = new BrowserProvider(provider as Eip1193Provider, 'any')
  if (requestSignal)
    rpcProvider.ccipReadFetch = async (transaction, data, urls) => {
      const signal = requestSignal()
      if (signal.aborted || !transaction.to || !urls.length) return null
      const sender = transaction.to.toLowerCase()
      data = data.toLowerCase()

      for (const url of urls) {
        if (signal.aborted) return null
        const request = new FetchRequest(url.replace('{sender}', sender).replace('{data}', data))
        if (!url.includes('{data}')) request.body = { sender, data }
        // Use a transport that can close the actual socket, including after a redirect.
        const transportSignal = AbortSignal.any([signal, AbortSignal.timeout(request.timeout)])
        request.getUrlFunc = async (outbound) => {
          for (let redirects = 0; redirects <= 5; redirects++) {
            const response = await fetch(outbound.url, {
              method: outbound.method,
              headers: outbound.headers,
              ...(outbound.hasBody() && { body: Buffer.from(outbound.body) }),
              redirect: 'manual',
              signal: transportSignal
            })
            const location = response.headers.get('location')
            if (location && [301, 302, 307, 308].includes(response.status)) {
              await response.body?.cancel()
              outbound = outbound.redirect(location)
              continue
            }
            return {
              statusCode: response.status,
              statusMessage: response.statusText,
              headers: Object.fromEntries(response.headers),
              body: new Uint8Array(await response.arrayBuffer())
            }
          }
          throw new Error('Too many ENS gateway redirects')
        }
        const cancel = () => request.cancel()
        try {
          signal.addEventListener('abort', cancel, { once: true })
          const response = await request.send().catch(() => null)
          if (signal.aborted) return null
          if (!response) continue
          try {
            const result = response.bodyJson as { data?: unknown }
            if (typeof result?.data === 'string' && result.data) return result.data
          } catch {
            // The next gateway may have a usable response.
          }
          if (response.statusCode >= 400 && response.statusCode < 500) {
            throw makeError('ENS gateway did not find the record', 'OFFCHAIN_FAULT', {
              reason: '404_MISSING_RESOURCE',
              transaction
            })
          }
        } finally {
          signal.removeEventListener('abort', cancel)
        }
      }
      throw makeError('ENS gateways could not resolve the record', 'OFFCHAIN_FAULT', {
        reason: '500_SERVER_ERROR',
        transaction
      })
    }
  return rpcProvider
}

export default function createEns(
  provider: EthereumProvider,
  web3Provider?: Web3Provider,
  requestSignal?: () => AbortSignal
) {
  const resolverProvider = web3Provider || createEnsRpcProvider(provider as Eip1193Provider, requestSignal)
  const resolve = async (name: string, options: { timeout?: number } = {}) => {
    const operation = async () => {
      const chain = await waitForProvider(provider)
      const resolver = await resolverProvider.getResolver(name)
      if (!resolver) throw new Error(`No ENS resolver configured for ${name}`)

      const ethAddress = await resolver.getAddress()
      return {
        name,
        chain,
        addresses: { eth: ethAddress?.toLowerCase() || '' }
      }
    }

    return withTimeout(operation(), options.timeout || 60_000)
  }

  const reverseLookup = async (addresses: string | string[]) => {
    await waitForProvider(provider)
    const values = typeof addresses === 'string' ? [addresses] : addresses

    return Promise.all(
      values.map((address) =>
        resolverProvider.lookupAddress(address).then(
          (name) => name || '',
          () => ''
        )
      )
    )
  }

  return { resolve, reverseLookup }
}
