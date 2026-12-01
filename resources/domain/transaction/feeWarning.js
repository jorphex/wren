import BigNumber from 'bignumber.js'

import { usesBaseFee } from '.'
import { externalServiceEnabled } from '../externalServices'
import { safeNetworkMetadata } from '../networkMetadata'

const FEE_WARNING_THRESHOLD_USD = 50

export function estimateMaxFeeUSD(store, chain, transaction) {
  const network = store('main.networks', chain.type, chain.id)
  const { nativeCurrency } = safeNetworkMetadata(store('main.networksMeta', chain.type, chain.id), network)
  const nativeUSD = network?.isTestnet ? 0 : (nativeCurrency.usd?.price ?? 0)
  const gasLimit = BigNumber(transaction.gasLimit, 16)
  const maxFeePerGas = BigNumber(
    usesBaseFee(transaction) ? transaction.maxFeePerGas : transaction.gasPrice,
    16
  )
  const maxFeeUSD = maxFeePerGas.times(gasLimit).shiftedBy(-18).times(nativeUSD)

  return { maxFeeUSD, currentSymbol: nativeCurrency.symbol }
}

export function gasFeeWarningDetails(store, { maxFeeUSD, currentSymbol }) {
  if (!externalServiceEnabled(store('main.externalServices'), 'prices')) return null
  const feeUSD = maxFeeUSD.toFixed(2, BigNumber.ROUND_UP)
  if (!(maxFeeUSD.toNumber() > FEE_WARNING_THRESHOLD_USD || feeUSD === '0.00')) return null
  if (store('main.mute.gasFeeWarning')) return null
  return { feeUSD, currentSymbol }
}
