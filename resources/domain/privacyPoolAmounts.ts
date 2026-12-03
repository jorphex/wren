import type { PrivacyPoolAsset, PrivacyPoolShieldInfo } from './privacyPools'
import { parseTokenDecimalAmount } from './token/amount'

export const privacyPoolUsdcAddresses = {
  1: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  8453: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
} as const

export const privacyPoolDecimals = (asset: PrivacyPoolAsset) => (asset === 'ETH' ? 18 : 6)
export const privacyPoolAmountLimit = 2n ** 128n - 1n

export function shieldAmountError(
  asset: PrivacyPoolAsset,
  amount: string,
  info: Pick<PrivacyPoolShieldInfo, 'balance' | 'hasGasBalance' | 'minimum'>
) {
  const decimals = privacyPoolDecimals(asset)
  const value = parseTokenDecimalAmount(amount, decimals)
  if (info.minimum === null) return `${asset} deposits are unavailable on this network.`
  if (!value || value > privacyPoolAmountLimit) return `Enter a valid ${asset} amount.`
  const balance = parseTokenDecimalAmount(info.balance, decimals) ?? 0n
  if (value > balance) return `Insufficient ${asset} balance.`
  if (!info.hasGasBalance) return 'Insufficient ETH for network fees.'
  if (asset === 'ETH' && value === balance) return 'Leave ETH for network fees.'
  if (value < (parseTokenDecimalAmount(info.minimum, decimals) ?? 0n)) {
    return `Minimum shield is ${info.minimum} ${asset}.`
  }
  return undefined
}
