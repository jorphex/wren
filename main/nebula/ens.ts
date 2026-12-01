import { BrowserProvider } from 'ethers'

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

export default function createEns(
  provider: EthereumProvider,
  web3Provider: Web3Provider = new BrowserProvider(provider as Eip1193Provider, 'any')
) {
  const resolve = async (name: string, options: { timeout?: number } = {}) => {
    const operation = async () => {
      const chain = await waitForProvider(provider)
      const resolver = await web3Provider.getResolver(name)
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
        web3Provider.lookupAddress(address).then(
          (name) => name || '',
          () => ''
        )
      )
    )
  }

  return { resolve, reverseLookup }
}
