import log from 'electron-log'
import BigNumber from 'bignumber.js'

import { NATIVE_CURRENCY } from '../../../resources/constants'
import { toTokenId } from '../../../resources/domain/balance'
import { isNetworkConnected } from '../../../resources/utils/chains'
import { isYearnSystemTokenId, YEARN_SYSTEM_TOKENS } from '../../yearn/catalog'
import BalancesWorkerController from './controller'
import { CurrencyBalance, TokenBalance } from './scan'

import type { Balance, Chain, Token, WithTokenId } from '../../store/state'
import { requireStoreActionFrom } from '../../store/actionFrom'

const RESTART_WAIT = 5 // seconds

// time to wait in between scans, in seconds
const scanInterval = {
  active: 20,
  inactive: 60 * 10
}

export default function (store: Store) {
  const storeApi = {
    getActiveAddress: () => (store('selected.current') || '') as Address,
    getNativeCurrencySymbol: (id: number) =>
      store('main.networksMeta.ethereum', id, 'nativeCurrency', 'symbol') as string,
    getNativeCurrencyDecimals: (id: number) => {
      const decimals = store('main.networksMeta.ethereum', id, 'nativeCurrency', 'decimals')
      return typeof decimals === 'number' && Number.isInteger(decimals) && decimals >= 0 && decimals <= 255
        ? decimals
        : 18
    },
    getConnectedNetworks: () => {
      const networks = Object.values(store('main.networks.ethereum') || {}) as Chain[]
      return networks.filter(isNetworkConnected)
    },
    getCustomTokens: () => (store('main.tokens.custom') || []) as Token[],
    getKnownTokens: (address?: Address): Token[] => (address && store('main.tokens.known', address)) || [],
    getCurrencyBalances: (address: Address) => {
      return ((store('main.balances', address) || []) as Balance[]).filter(
        (balance) => balance.address === NATIVE_CURRENCY
      )
    },
    getTokenBalances: (address: Address) => {
      return ((store('main.balances', address) || []) as Balance[]).filter(
        (balance) => balance.address !== NATIVE_CURRENCY
      )
    }
  }

  let scan: NodeJS.Timeout | null
  let workerController: BalancesWorkerController | null
  let onResume: (() => void) | null
  let restartTimer: NodeJS.Timeout | undefined

  function handleClose() {
    workerController = null
    stopScan()
    log.warn(`balances controller stopped, restarting in ${RESTART_WAIT} seconds`)
    restartTimer = setTimeout(() => {
      restartTimer = undefined
      restart()
    }, RESTART_WAIT * 1000)
  }

  function runWhenReady(fn: () => unknown) {
    if (workerController?.isRunning()) {
      // worker is running, start the scan
      fn()
    } else {
      log.verbose('worker controller not running yet, waiting for ready event')

      // wait for worker to be ready
      workerController?.once('ready', fn)
    }
  }

  function start() {
    log.verbose('starting balances updates')

    workerController = new BalancesWorkerController()

    workerController.once('close', handleClose)
    workerController.on('chainBalances', (address, balances) => {
      handleUpdate(address, handleChainBalanceUpdate.bind(null, balances))
    })

    workerController.on('tokenBalances', (address, balances) => {
      handleUpdate(address, handleTokenBalanceUpdate.bind(null, balances))
    })

    workerController.on('tokenBlacklist', (address, tokens) => {
      handleUpdate(address, handleTokenBlacklistUpdate.bind(null, tokens))
    })
  }

  function restart() {
    start()
    setAddress(storeApi.getActiveAddress())
  }

  function resume() {
    if (onResume) onResume()

    onResume = null
  }

  function pause() {
    if (stopScan()) {
      log.debug('Pausing balances scan')

      const address = storeApi.getActiveAddress()

      if (address) {
        // even when paused ensure data is updated every 10 minutes
        resetScan(address, scanInterval.inactive)

        onResume = () => {
          log.verbose('resuming balances scan')

          startScan(address)
        }
      }
    }
  }

  function stop() {
    log.verbose('stopping balances updates')

    stopScan()
    clearTimeout(restartTimer)
    restartTimer = undefined

    if (workerController) {
      // if controller is explicitly stopped, don't attempt to restart
      workerController.off('close', handleClose)
      workerController.close()
      workerController = null
    }
  }

  function startScan(address: Address) {
    stopScan()

    if (onResume) onResume = null

    log.verbose('starting balances scan')

    const initiateScan = () => {
      // do an initial scan before starting the timer
      setTimeout(() => {
        updateActiveBalances(address)
      }, 0)

      resetScan(address, scanInterval.active)
    }

    runWhenReady(initiateScan)
  }

  function stopScan() {
    if (scan) {
      clearTimeout(scan)
      scan = null

      return true
    }

    return false
  }

  function resetScan(address: Address, interval: number) {
    scan = setTimeout(() => {
      if (workerController?.isRunning()) {
        setTimeout(() => {
          updateActiveBalances(address)
        }, 0)
      }

      resetScan(address, interval)
    }, interval * 1000)
  }

  function updateActiveBalances(address: Address) {
    const activeNetworkIds = storeApi.getConnectedNetworks().map((network) => network.id)
    updateBalances(address, activeNetworkIds)
  }

  function updateBalances(address: Address, chains: number[]) {
    const customTokens = storeApi.getCustomTokens()
    const knownTokens = storeApi.getKnownTokens(address)
    const seenTokens = new Set<string>()
    const trackedTokens = [...customTokens, ...knownTokens, ...YEARN_SYSTEM_TOKENS].filter((token) => {
      const tokenId = toTokenId(token)
      if (!chains.includes(token.chainId) || seenTokens.has(tokenId)) return false
      seenTokens.add(tokenId)
      return true
    })

    if (trackedTokens.length > 0) {
      workerController?.updateKnownTokenBalances(address, trackedTokens)
    }

    workerController?.updateChainBalances(
      address,
      chains.map((chainId) => ({ chainId, decimals: storeApi.getNativeCurrencyDecimals(chainId) }))
    )
    workerController?.scanForTokenBalances(address, trackedTokens, chains)
  }

  function handleUpdate(address: Address, updateFn: (address: Address) => void) {
    // because updates come from another process its possible to receive updates after an account
    // has been removed but before we stop the scan, so check to make sure the account exists
    if (store('main.accounts', address)) {
      updateFn(address)
    }
  }

  function handleChainBalanceUpdate(balances: CurrencyBalance[], address: Address) {
    const currentByChain = new Map(
      storeApi.getCurrencyBalances(address).map((balance) => [balance.chainId, balance.balance])
    )
    const changed = balances
      .filter((balance) => currentByChain.get(balance.chainId) !== balance.balance)
      .map((balance) => ({
        ...balance,
        symbol: storeApi.getNativeCurrencySymbol(balance.chainId),
        address: NATIVE_CURRENCY
      }))

    if (changed.length > 0) {
      requireStoreActionFrom(store, 'setBalances')(address, changed)
    }
  }

  function handleTokenBalanceUpdate(balances: TokenBalance[], address: Address) {
    if (!balances.length) {
      requireStoreActionFrom(store, 'accountTokensUpdated')(address)
      return
    }

    const storedBalances = new Map<string, { balance: string; duplicate: boolean }>()
    for (const balance of storeApi.getTokenBalances(address)) {
      const tokenId = toTokenId(balance)
      const stored = storedBalances.get(tokenId)
      if (stored) stored.duplicate = true
      else storedBalances.set(tokenId, { balance: balance.balance, duplicate: false })
    }

    const customTokens = new Map(storeApi.getCustomTokens().map((token) => [toTokenId(token), token]))
    const changedBalances: Array<TokenBalance & Pick<Token, 'logoURI'>> = []
    for (const balance of balances) {
      const tokenId = toTokenId(balance)
      const current = storedBalances.get(tokenId)
      const customToken = customTokens.get(tokenId)
      const amountChanged = current ? current.balance !== balance.balance : parseInt(balance.balance) !== 0
      if (!amountChanged && !current?.duplicate && !customToken) continue

      // Discovery reads can finish after a custom-token edit. Keep saved metadata authoritative.
      changedBalances.push(
        customToken
          ? {
              ...balance,
              name: customToken.name,
              symbol: customToken.symbol,
              decimals: customToken.decimals,
              logoURI: customToken.logoURI || '',
              displayBalance: new BigNumber(balance.balance).shiftedBy(-customToken.decimals).toString()
            }
          : balance
      )
    }

    if (changedBalances.length > 0) {
      requireStoreActionFrom(store, 'setBalances')(address, changedBalances)

      const knownTokens = new Set(storeApi.getKnownTokens(address).map(toTokenId))
      const isKnown = (balance: TokenBalance) => knownTokens.has(toTokenId(balance))

      // add any non-zero balances to the list of known tokens
      const unknownBalances = changedBalances.filter((b) => parseInt(b.balance) > 0 && !isKnown(b))

      if (unknownBalances.length > 0) {
        requireStoreActionFrom(store, 'addKnownTokens')(address, unknownBalances)
      }

      // remove zero balances from the list of known tokens
      const zeroBalances = changedBalances.reduce((zeroBalSet, balance) => {
        const tokenId = toTokenId(balance)
        if (parseInt(balance.balance) === 0 && knownTokens.has(tokenId)) {
          zeroBalSet.add(tokenId)
        }
        return zeroBalSet
      }, new Set<string>())

      if (zeroBalances.size) {
        requireStoreActionFrom(store, 'removeKnownTokens')(address, zeroBalances)
      }
    }

    requireStoreActionFrom(store, 'accountTokensUpdated')(address)
  }

  function handleTokenBlacklistUpdate(tokensToRemove: Set<string>) {
    const removableTokens = new Set([...tokensToRemove].filter((tokenId) => !isYearnSystemTokenId(tokenId)))
    const includesBlacklistedTokens = (arr: WithTokenId[]) =>
      arr.some((val) => removableTokens.has(toTokenId(val)))

    const balances: Record<string, Balance[]> = store('main.balances')
    const knownTokens: Record<string, Token[]> = store('main.tokens.known')

    Object.entries(balances).forEach(([accountAddress, balances]) => {
      if (includesBlacklistedTokens(balances)) {
        requireStoreActionFrom(store, 'removeBalances')(accountAddress, removableTokens)
      }
    })

    Object.entries(knownTokens).forEach(([accountAddress, tokens]) => {
      if (includesBlacklistedTokens(tokens)) {
        requireStoreActionFrom(store, 'removeKnownTokens')(accountAddress, removableTokens)
      }
    })
  }

  function setAddress(address: Address) {
    if (!workerController) {
      log.warn('tried to set address but balances controller is not running')
      return
    }

    if (address) {
      log.verbose('setting address for balances updates')
      startScan(address)
    } else {
      log.verbose('clearing address for balances updates')
      stopScan()
    }
  }

  function addNetworks(address: Address, chains: number[]) {
    if (!workerController) {
      log.warn('tried to add networks but balances controller is not running')
      return
    }

    log.verbose('adding network balances updates')
    runWhenReady(() => updateBalances(address, chains))
  }

  function addTokens(address: Address, tokens: Token[]) {
    if (!workerController) {
      log.warn('tried to add tokens but balances controller is not running')
      return
    }

    log.verbose('adding token balances updates')
    runWhenReady(() => workerController?.updateKnownTokenBalances(address, tokens))
  }

  return { start, stop, resume, pause, setAddress, addNetworks, addTokens }
}
