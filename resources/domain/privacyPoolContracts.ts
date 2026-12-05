import { WREN_PRIVACY_POOLS_ORIGIN, originIdForName } from './origin'
import { parseRpcQuantity } from './transaction/quantity'

export const privacyPoolKeystore = '0x6E463391c79b7e1A88eF26E0B023f9A6C9938a71'
export const privacyPoolRouters = {
  1: {
    ETH: '0x77613D670BB9fD48A9898D0eac8ebf21B566F960',
    USDC: '0xe76E793d776c1e207aD7a7fa7C57d27420d85110'
  },
  8453: {
    ETH: '0xc0FBB5D5936a6f089C1B30Ff0Fd0BEAd27b9F766',
    USDC: '0xaaE55aFcF94c1604C5713CD19510c5140e8Afa0e'
  }
} as const

export const privacyPoolsOriginId = originIdForName(WREN_PRIVACY_POOLS_ORIGIN)

export function privacyPoolReviewCall(req: {
  origin?: string
  data?: { to?: string; data?: string; chainId?: string; value?: string }
}) {
  if (req.origin !== privacyPoolsOriginId || !req.data) return undefined
  const { to, data, chainId, value } = req.data
  const target = to?.toLowerCase()
  const selector = data?.slice(0, 10).toLowerCase()
  const chain = parseRpcQuantity(chainId)
  if (chain !== 1n && chain !== 8453n) return undefined
  if (target === privacyPoolKeystore.toLowerCase() && parseRpcQuantity(value) === 0n) {
    if (selector === '0x735aeddc') return 'setAuthPolicy'
    if (selector === '0x73897d65') return 'setViewingKey'
  }
  const routers = privacyPoolRouters[chain === 1n ? 1 : 8453]
  if (target === routers.ETH.toLowerCase() && selector === '0x31c09bb4') return 'depositExactSharesNative'
  if (target === routers.USDC.toLowerCase() && selector === '0xc63148e8') return 'depositExactShares'
  return undefined
}
