import React from 'react'
import Restore from 'react-restore'

import AssetMark from '../../../../../resources/Components/AssetMark'
import { resolveChainIdentityColor } from '../../../../../resources/Components/ChainIdentityMark'
import { DisplayFiatPrice, DisplayValue } from '../../../../../resources/Components/DisplayValue'
import { externalServiceEnabled } from '../../../../../resources/domain/externalServices'

export class Balance extends React.Component {
  render() {
    const { symbol, balance, i, scanning, chainId } = this.props
    const { priceChange, decimals, balance: balanceValue, usdRate: currencyRate, logoURI } = balance
    const change = parseFloat(priceChange)
    const direction = change < 0 ? -1 : change > 0 ? 1 : 0
    let priceChangeClass = 'signerBalanceCurrentPriceChange'
    if (direction !== 0) {
      if (direction === 1) {
        priceChangeClass += ' signerBalanceCurrentPriceChangeUp'
      } else {
        priceChangeClass += ' signerBalanceCurrentPriceChangeDown'
      }
    }
    const name = balance.name || symbol

    const displayPriceChange = () => {
      if (!priceChange) {
        return ''
      }
      return `(${direction === 1 ? '+' : ''}${priceChange}%)`
    }
    const chain = this.store('main.networks.ethereum', chainId)
    const { name: chainName = '', isTestnet = false } = chain
    const primaryColor = this.store('main.networksMeta.ethereum', chainId, 'primaryColor')
    const chainColor = resolveChainIdentityColor(chainId, isTestnet, primaryColor).color

    const hideBalances = this.store('selected.hideBalances')
    const pricesEnabled = externalServiceEnabled(this.store('main.externalServices'), 'prices')

    return (
      <div
        className={`signerBalance${i === 0 ? ' signerBalanceBase' : ''}${pricesEnabled ? '' : ' signerBalanceNoPrices'}`}
        key={symbol}
        onMouseDown={() => this.setState({ selected: i })}
      >
        {scanning && <div className='signerBalanceLoading' style={{ animationDelay: 0.15 * i + 's' }} />}
        <div className='signerBalanceInner' style={{ opacity: !scanning ? 1 : 0 }}>
          <div className='signerBalanceIcon'>
            <AssetMark
              appearance='plain'
              className='balancesAssetMark'
              asset={{
                ...balance,
                address: balance.address,
                chainId,
                isTestnet,
                logoURI,
                chainColor,
                symbol
              }}
            />
          </div>
          <div className='signerBalanceChain'>{chainName}</div>
          <div className='signerBalanceCurrency' title={name}>
            {name}
          </div>
          <div className='signerBalanceValue' title={symbol}>
            {hideBalances ? (
              <span className='signerBalancePrivateValue' aria-label='Balance hidden'>
                •••• <span>{symbol}</span>
              </span>
            ) : (
              <DisplayValue
                type='ether'
                value={balanceValue}
                valueDataParams={{ decimals }}
                currencySymbol={symbol}
              />
            )}
          </div>
          {pricesEnabled ? (
            <div className='signerBalancePrice'>
              <div className='signerBalanceOk'>
                <span className='signerBalanceCurrentPrice'>
                  <DisplayFiatPrice decimals={decimals} currencyRate={currencyRate} isTestnet={isTestnet} />
                </span>
                <span className={priceChangeClass}>
                  <span>{displayPriceChange()}</span>
                </span>
              </div>
              {hideBalances ? (
                <span className='signerBalancePrivatePrice' aria-label='Value hidden'>
                  $••••
                </span>
              ) : (
                <DisplayValue
                  type='fiat'
                  value={balanceValue}
                  valueDataParams={{ decimals, currencyRate, isTestnet }}
                  currencySymbol='$'
                  displayDecimals={false}
                />
              )}
            </div>
          ) : null}
        </div>
      </div>
    )
  }
}

export default Restore.connect(Balance)
