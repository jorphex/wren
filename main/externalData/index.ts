import log from 'electron-log'

import store from '../store'
import { externalAllowed, externalFetch } from '../externalServices'
import Rates from './assets'
import { loadDefiLlamaPrices } from './assets/provider'
import { createGeckoTerminalPrices } from './assets/geckoTerminal'
import Balances from './balances'
import { arraysMatch, debounce } from '../../resources/utils'
import { isNetworkConnected } from '../../resources/utils/chains'

import type { Chain, Token } from '../store/state'

export interface DataScanner {
  close: () => void
}

const storeApi = {
  getActiveAddress: () => (store('selected.current') || '') as Address,
  getCustomTokens: () => (store('main.tokens.custom') || []) as Token[],
  getKnownTokens: (address?: Address) => ((address && store('main.tokens.known', address)) || []) as Token[],
  getConnectedNetworks: () => {
    const networks = Object.values(store('main.networks.ethereum') || {}) as Chain[]
    return networks.filter(isNetworkConnected)
  }
}

const priceFetch = externalFetch('prices')
const loadPoolPrices = createGeckoTerminalPrices(priceFetch)

export default function () {
  const rates = Rates(
    store,
    (ids, signal) => loadDefiLlamaPrices(ids, priceFetch, Date.now, signal),
    loadPoolPrices
  )
  const balances = Balances(store)

  let connectedChains: number[] = [],
    activeAccount: Address = ''
  let pauseScanningDelay: NodeJS.Timeout | undefined

  balances.start()

  let pricesEnabled: boolean | undefined
  const pricePreference = store.observer(() => {
    const enabled = externalAllowed('prices')
    if (pricesEnabled === enabled) return
    pricesEnabled = enabled
    if (enabled) rates.start()
    else rates.stop()
  }, 'externalData:pricePreference')

  const handleNetworkUpdate = debounce((newlyConnected: number[]) => {
    log.verbose('updating external data due to network update(s)', { connectedChains, newlyConnected })

    rates.updateSubscription(connectedChains, activeAccount)

    if (newlyConnected.length > 0 && activeAccount) {
      balances.addNetworks(activeAccount, newlyConnected)
    }
  }, 500)

  const handleAddressUpdate = debounce(() => {
    log.verbose('updating external data for an address change')

    balances.setAddress(activeAccount)
    rates.updateSubscription(connectedChains, activeAccount)
  }, 800)

  const handleTokensUpdate = debounce((tokens: Token[]) => {
    log.verbose('updating external data for a token change')

    if (activeAccount) {
      balances.addTokens(activeAccount, tokens)
    }

    rates.updateSubscription(connectedChains, activeAccount)
  })

  const allNetworksObserver = store.observer(() => {
    const connectedNetworkIds = storeApi
      .getConnectedNetworks()
      .map((n) => n.id)
      .sort()

    if (!arraysMatch(connectedChains, connectedNetworkIds)) {
      const newlyConnectedNetworks = connectedNetworkIds.filter((c) => !connectedChains.includes(c))
      connectedChains = connectedNetworkIds

      handleNetworkUpdate(newlyConnectedNetworks)
    }
  }, 'externalData:networks')

  const activeAddressObserver = store.observer(() => {
    const activeAddress = storeApi.getActiveAddress()
    const knownTokens = storeApi.getKnownTokens(activeAddress)

    if (activeAddress !== activeAccount) {
      activeAccount = activeAddress
      handleAddressUpdate()
    } else {
      handleTokensUpdate(knownTokens)
    }
  }, 'externalData:activeAccount')

  const customTokensObserver = store.observer(() => {
    const customTokens = storeApi.getCustomTokens()
    handleTokensUpdate(customTokens)
  }, 'externalData:customTokens')

  const trayObserver = store.observer(() => {
    const open = store('tray.open')

    if (!open) {
      // pause balance scanning after the tray is out of view for one minute
      if (!pauseScanningDelay) {
        pauseScanningDelay = setTimeout(balances.pause, 1000)
      }
    } else {
      if (pauseScanningDelay) {
        clearTimeout(pauseScanningDelay)
        pauseScanningDelay = undefined

        balances.resume()
      }
    }
  }, 'externalData:tray')

  return {
    close: () => {
      allNetworksObserver.remove()
      activeAddressObserver.remove()
      customTokensObserver.remove()
      trayObserver.remove()
      pricePreference.remove()

      rates.stop()
      balances.stop()

      if (pauseScanningDelay) {
        clearTimeout(pauseScanningDelay)
      }
    }
  } as DataScanner
}
