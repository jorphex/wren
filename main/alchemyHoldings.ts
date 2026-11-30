import { z } from 'zod'
import { alchemyNetwork, ALCHEMY_DISCOVERY_ERRORS } from '../resources/domain/tokenDiscovery'
import { readJsonWithLimit } from '../resources/utils/fetch'
import { KeychainAccessError, type createAlchemyApiKeyStore } from './contractVerification/credentialStorage'

const endpoint = 'https://api.g.alchemy.com/data/v1/assets/tokens/balances/by-address'
const row = z.object({
  address: z.string().regex(/^0x[0-9a-f]{40}$/iu),
  network: z.string(),
  tokenAddress: z.string().regex(/^0x[0-9a-f]{40}$/iu),
  tokenBalance: z.string().regex(/^0x[0-9a-f]{1,64}$/iu)
})
const pageSchema = z.object({
  data: z.object({ tokens: z.array(z.unknown()).max(100), pageKey: z.unknown().optional() }),
  error: z.unknown().optional()
})

export class AlchemyDiscoveryError extends Error {
  constructor(public readonly code: (typeof ALCHEMY_DISCOVERY_ERRORS)[number]) {
    super(code)
  }
}

export function createAlchemyHoldings(
  credential: Pick<ReturnType<typeof createAlchemyApiKeyStore>, 'load' | 'getRevision'>,
  fetchImpl: typeof fetch = fetch
) {
  return async (
    account: string,
    chainId: number,
    cursor: string | undefined,
    signal: AbortSignal,
    isCurrent: () => boolean
  ) => {
    const network = alchemyNetwork(chainId)
    if (!network) throw new AlchemyDiscoveryError('alchemy-unavailable')
    const assertCurrent = () => {
      if (signal.aborted || !isCurrent()) throw new AlchemyDiscoveryError('alchemy-lookup-expired')
    }
    assertCurrent()
    const credentialRevision = credential.getRevision()
    let key
    try {
      key = await credential.load()
    } catch (error) {
      throw new AlchemyDiscoveryError(
        error instanceof KeychainAccessError ? 'keychain-unavailable' : 'alchemy-storage-unavailable'
      )
    }
    if (!key) throw new AlchemyDiscoveryError('alchemy-key-required')
    try {
      assertCurrent()
      if (credentialRevision !== credential.getRevision()) {
        throw new AlchemyDiscoveryError('alchemy-lookup-expired')
      }
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          addresses: [{ address: account, networks: [network] }],
          includeNativeTokens: false,
          includeErc20Tokens: true,
          ...(cursor && { pageKey: cursor })
        }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(6_000)])
      })
      if (!response.ok) {
        void response.body?.cancel().catch(() => {})
        if (response.status === 401 || response.status === 403)
          throw new AlchemyDiscoveryError('alchemy-key-rejected')
        if (response.status === 429) throw new AlchemyDiscoveryError('alchemy-rate-limited')
        throw new AlchemyDiscoveryError('alchemy-unavailable')
      }
      const { data, error } = pageSchema.parse(await readJsonWithLimit<unknown>(response, 128 * 1024))
      let partial = Boolean(error)
      const addresses = data.tokens.flatMap((candidate) => {
        const parsed = row.safeParse(candidate)
        if (
          !parsed.success ||
          parsed.data.address.toLowerCase() !== account ||
          parsed.data.network !== network
        ) {
          partial = true
          return []
        }
        const token = parsed.data.tokenAddress.toLowerCase()
        if (BigInt(parsed.data.tokenBalance) === 0n || token === '0x' + '0'.repeat(40)) return []
        return [token]
      })
      const cursorResult = z.string().min(1).max(2048).safeParse(data.pageKey)
      return {
        addresses,
        cursor: cursorResult.success ? cursorResult.data : undefined,
        partial: partial || (data.pageKey != null && !cursorResult.success)
      }
    } catch (error) {
      if (error instanceof AlchemyDiscoveryError) throw error
      throw new AlchemyDiscoveryError('alchemy-unavailable')
    }
  }
}
