import { externalServiceEnabled } from '../../../../../resources/domain/externalServices'
import React from 'react'
import Restore from 'react-restore'
import BigNumber from 'bignumber.js'

import emptyBalances from 'url:../../../../../asset/ui/wren-empty-balances-v2.png'

import Icon from '../../../../../resources/Components/Icon'
import link from '../../../../../resources/link'
import Balance from '../Balance'
import { formatUsdRate, sortByTotalValue as byTotalValue } from '../../../../../resources/domain/balance'
import { matchFilter } from '../../../../../resources/utils'
import { presentBalances } from '../presentBalances'

import { Cluster, ClusterRow, ClusterValue } from '../../../../../resources/Components/Cluster'
import WrenEmptyState from '../../../../../resources/Components/WrenEmptyState'

export class BalancesExpanded extends React.Component {
  constructor(...args) {
    super(...args)
    this.state = { balanceFilter: '', showHighHotMessage: false }
  }

  getBalances(rawBalances, rates) {
    const pricesEnabled = externalServiceEnabled(this.store('main.externalServices'), 'prices')
    const networks = this.store('main.networks.ethereum') || {}
    const networksMeta = this.store('main.networksMeta.ethereum')
    const filter = this.state.balanceFilter

    let balances = presentBalances(rawBalances, { rates, networks, networksMeta, pricesEnabled })
    if (filter) {
      balances = balances.filter((balance) =>
        matchFilter(filter, [networks[balance.chainId]?.name, balance.name, balance.symbol])
      )
    }
    balances.sort(byTotalValue)

    const totalValue = balances.reduce((a, b) => a.plus(b.totalValue), BigNumber(0))

    return { balances, totalDisplayValue: formatUsdRate(totalValue, 0), totalValue }
  }

  renderAccountFilter() {
    const hasFilter = Boolean(this.state.balanceFilter)

    return (
      <div className={`panelFilterAccount balanceFilter${hasFilter ? ' balanceFilterHasValue' : ''}`}>
        <div className='panelFilterIcon'>
          <Icon name='search' size={15} />
        </div>
        <div className='panelFilterInput'>
          <input
            aria-label='Filter balances'
            placeholder='Search balances'
            className='wrenInput wrenInputQuiet'
            type='text'
            spellCheck='false'
            onChange={(e) => {
              const value = e.target.value
              this.setState({ balanceFilter: value })
            }}
            value={this.state.balanceFilter}
          />
        </div>
        {hasFilter ? (
          <button
            type='button'
            aria-label='Clear balance filter'
            title='Clear balance filter'
            className='panelFilterClear wrenControl wrenControlGhost wrenControlIcon'
            onClick={() => {
              this.setState({ balanceFilter: '' })
            }}
          >
            <Icon name='close' size={12} />
          </button>
        ) : null}
      </div>
    )
  }

  render() {
    const pricesEnabled = externalServiceEnabled(this.store('main.externalServices'), 'prices')
    const { address, lastSignerType } = this.store('main.accounts', this.props.account)
    const storedBalances = this.store('main.balances', address) || []
    const rates = this.store('main.rates')

    const { balances, totalDisplayValue, totalValue } = this.getBalances(storedBalances, rates)

    const lastBalanceUpdate = this.store('main.accounts', address, 'balances.lastUpdated')

    // scan if balances are more than a minute old
    const scanning = !lastBalanceUpdate || new Date() - new Date(lastBalanceUpdate) > 1000 * 60
    const hotSigner = ['ring', 'seed'].includes(lastSignerType)
    const hideBalances = this.store('selected.hideBalances')
    const initialLoading = scanning && balances.length === 0

    return (
      <div className='accountViewScroll accountLedgerView balancesExpandedView'>
        {this.renderAccountFilter()}
        <div className='balancesExpandedScroll'>
          <section className='balancesExpandedLedger' aria-label='Balances'>
            {initialLoading ? (
              <div className='signerBalancesLoading' role='status'>
                <span>Loading balances…</span>
              </div>
            ) : null}
            {!initialLoading && balances.length === 0 ? (
              this.state.balanceFilter ? (
                <div className='wrenEmptyFilter'>No matching balances</div>
              ) : (
                <WrenEmptyState
                  image={emptyBalances}
                  transparentImage={true}
                  title='No balances yet'
                  copy='Assets appear here after Wren checks your enabled networks.'
                  expanded
                />
              )
            ) : (
              <Cluster>
                {balances.map(({ chainId, symbol, ...balance }, i) => {
                  return (
                    <ClusterRow key={`${chainId}:${balance.address || symbol}`}>
                      <ClusterValue>
                        <Balance
                          chainId={chainId}
                          symbol={symbol}
                          balance={balance}
                          i={i}
                          scanning={initialLoading}
                        />
                      </ClusterValue>
                    </ClusterRow>
                  )
                })}
              </Cluster>
            )}
            {!initialLoading ? (
              <div className='signerBalanceTotal'>
                <div className='signerBalanceButtons'>
                  <button
                    type='button'
                    className='signerBalanceButton signerBalanceAddToken wrenControl wrenControlSecondary'
                    onClick={() => {
                      link.send('tray:action', 'navDash', { view: 'tokens', data: { notify: 'addToken' } })
                    }}
                  >
                    <span>Add token</span>
                  </button>
                </div>
                {pricesEnabled ? (
                  <div className='signerBalanceTotalText'>
                    <div className='signerBalanceTotalLabel'>{'Total'}</div>
                    <div className='signerBalanceTotalValue'>
                      {hideBalances ? (
                        <span aria-label='Total balance hidden'>$••••</span>
                      ) : (
                        <>
                          <span aria-hidden='true'>$</span>
                          {balances.length > 0 ? totalDisplayValue : '---.--'}
                        </>
                      )}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
          {!initialLoading && pricesEnabled && !hideBalances && totalValue.toNumber() > 10000 && hotSigner ? (
            <button
              type='button'
              className='signerBalanceWarning'
              aria-expanded={this.state.showHighHotMessage}
              onClick={() => this.setState({ showHighHotMessage: !this.state.showHighHotMessage })}
            >
              <div className='signerBalanceWarningTitle'>High-value account uses a hot signer</div>
              {this.state.showHighHotMessage ? (
                <div className='signerBalanceWarningMessage'>
                  {'Use a hardware signer to better protect this account.'}
                </div>
              ) : null}
            </button>
          ) : null}
        </div>
      </div>
    )
  }
}

export default Restore.connect(BalancesExpanded)
