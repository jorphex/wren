import { createBalance, isNativeCurrency, toTokenId } from '../../../../resources/domain/balance'
import { safeNetworkMetadata } from '../../../../resources/domain/networkMetadata'
import { isNetworkConnected } from '../../../../resources/utils/chains'

export function presentBalances(rawBalances, { rates, networks, networksMeta, pricesEnabled }) {
  const balances = []
  for (const raw of rawBalances) {
    const network = networks[raw.chainId]
    if (!isNetworkConnected(network)) continue

    const native = isNativeCurrency(raw.address)
    const currency = native ? safeNetworkMetadata(networksMeta?.[raw.chainId], network).nativeCurrency : null
    const rate = currency || rates[toTokenId(raw)] || {}
    const balance = createBalance(
      {
        ...raw,
        logoURI: currency?.icon || raw.logoURI,
        name: currency ? currency.name || network.name : raw.name,
        decimals: currency ? currency.decimals || 18 : raw.decimals,
        symbol: currency?.symbol || raw.symbol
      },
      pricesEnabled ? (network.isTestnet ? { price: 0 } : rate.usd) : undefined
    )
    balances.push({ ...balance, native })
  }
  return balances
}
