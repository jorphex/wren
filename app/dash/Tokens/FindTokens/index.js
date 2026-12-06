import { Component, useEffect, useRef, useState } from 'react'
import Restore from 'react-restore'
import BigNumber from 'bignumber.js'

import link from '../../../../resources/link'
import { alchemyNetwork } from '../../../../resources/domain/tokenDiscovery'
import { externalServiceEnabled } from '../../../../resources/domain/externalServices'
import AlchemyKey from './AlchemyKey'

const secondary = 'wrenControl wrenControlSecondary wrenControlCompact'
const lookupError = {
  'alchemy-disabled': 'Alchemy is off in Privacy settings.',
  'alchemy-key-required': 'Add an Alchemy API key in Settings → Advanced.',
  'alchemy-key-rejected': 'Alchemy rejected this key. Check it in Settings → Advanced.',
  'alchemy-storage-unavailable': 'Secure storage unavailable.',
  'keychain-unavailable': 'Restart Wren and allow Keychain access.',
  'alchemy-rate-limited': 'Alchemy is limiting requests. Try again shortly.',
  'alchemy-lookup-expired': 'This lookup expired. Start a new lookup.',
  'alchemy-unavailable': 'Alchemy is unavailable. Try again.'
}

function TokenResults({ scope, hideBalances, networkName }) {
  const alchemy = scope.source === 'alchemy'
  const [requestScope] = useState(() =>
    alchemy ? { ...scope, lookupId: window.crypto.randomUUID() } : scope
  )
  const activeRequest = useRef(null)
  const [pending, setPending] = useState('')
  const [page, setPage] = useState(null)
  const [message, setMessage] = useState('')
  const [added, setAdded] = useState([])
  useEffect(
    () => () => {
      activeRequest.current = null
      if (requestScope.source === 'alchemy')
        void link.invoke('tokens:cancelAlchemy', requestScope).catch(() => {})
    },
    [requestScope]
  )

  function showFailure(error, fallback) {
    if (error === 'alchemy-lookup-expired') setPage(null)
    setMessage(lookupError[error] || fallback)
  }

  async function find(offset) {
    if (activeRequest.current) return
    const request = { canceled: false }
    activeRequest.current = request
    setPending('lookup')
    setMessage('')
    if (alchemy && offset === 0) setPage(null)
    try {
      const result = await link.invoke('tokens:find', requestScope, offset)
      if (activeRequest.current !== request || request.canceled) return
      if (!result?.success) {
        showFailure(result?.error, 'Couldn’t check this page. Try again.')
        return
      }
      setPage((previous) => {
        if (!alchemy || !offset || !previous) return result
        return {
          ...result,
          matches: [...previous.matches, ...result.matches]
        }
      })
    } catch {
      if (activeRequest.current === request && !request.canceled)
        setMessage('Couldn’t check this page. Try again.')
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null
        setPending('')
      }
    }
  }

  async function track(token) {
    if (activeRequest.current) return
    const request = { canceled: false }
    activeRequest.current = request
    setPending(token.address)
    setMessage('')
    try {
      const result = await link.invoke('tokens:trackDiscovered', requestScope, token.address)
      if (activeRequest.current !== request || request.canceled) return
      if (!result?.success) {
        showFailure(result?.error, 'Couldn’t add this token. Check again.')
        return
      }
      setAdded((addresses) => [...addresses, token.address])
      setMessage(`${token.symbol} added to balances.`)
    } catch {
      if (activeRequest.current === request && !request.canceled)
        setMessage('Couldn’t add this token. Check again.')
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null
        setPending('')
      }
    }
  }

  const cancel = () => {
    if (!activeRequest.current) return
    activeRequest.current.canceled = true
    activeRequest.current = null
    if (alchemy) {
      void link.invoke('tokens:cancelAlchemy', requestScope).catch(() => {})
      setPage(null)
    }
    setPending('')
    setMessage('Lookup canceled.')
  }
  return (
    <>
      {alchemy ? (
        <p>
          Shares <span className='tokenDiscoveryAddress'>{scope.account}</span> on {networkName} with Alchemy.
        </p>
      ) : null}
      {page?.matches.map((token) => (
        <article className='tokenDiscoveryMatch' key={token.address}>
          <div>
            <strong>{token.symbol}</strong>
            <span>{token.name}</span>
            <span className='tokenDiscoveryAddress' title={token.address}>
              {token.address}
            </span>
            {hideBalances ? (
              <span aria-label='Balance hidden'>••••</span>
            ) : (
              <span className='tokenDiscoveryAmount'>
                {new BigNumber(token.balance).shiftedBy(-token.decimals).toFixed()}
              </span>
            )}
          </div>
          <button
            className={secondary}
            type='button'
            disabled={Boolean(pending) || added.includes(token.address)}
            aria-label={added.includes(token.address) ? undefined : `Add ${token.symbol} at ${token.address}`}
            onClick={() => track(token)}
          >
            {added.includes(token.address) ? 'Added' : pending === token.address ? 'Adding…' : 'Add'}
          </button>
        </article>
      ))}
      {pending === 'lookup' && <p role='status'>Checking balances…</p>}
      {!pending && page && !page.matches.length && (
        <p>{alchemy ? 'No new verified tokens yet.' : 'No new tokens on this page.'}</p>
      )}
      {page?.partial && <p>Some tokens could not be checked.</p>}
      {alchemy && page?.next != null && <p>More tokens may be available.</p>}
      {message && <p role='status'>{message}</p>}
      <div className='tokenDiscoveryActions'>
        {pending === 'lookup' ? (
          <button type='button' className={secondary} onClick={cancel}>
            Cancel
          </button>
        ) : (
          <>
            <button type='button' className={secondary} onClick={() => find(0)} disabled={Boolean(pending)}>
              {alchemy
                ? page
                  ? 'Start new lookup'
                  : 'Look up tokens'
                : page
                  ? 'Check again'
                  : 'Find tokens'}
            </button>
            {page?.next != null && (
              <button
                type='button'
                className={secondary}
                onClick={() => find(page.next)}
                disabled={Boolean(pending)}
              >
                {alchemy ? 'Load more' : 'Check next page'}
              </button>
            )}
          </>
        )}
      </div>
    </>
  )
}

class FindTokens extends Component {
  state = { account: '', chainId: '', source: 'activity' }

  render() {
    const saved = this.store('main.accounts') || {}
    const accounts = Object.keys(saved).filter((address) => /^0x[0-9a-f]{40}$/i.test(address))
    const networks = Object.values(this.store('main.networks.ethereum') || {}).filter(
      ({ on, connection }) => on && connection.endpoints.some((endpoint) => endpoint.on && endpoint.connected)
    )
    const selected = this.store('selected.current')
    const account = this.state.account || (accounts.includes(selected) ? selected : accounts[0]) || ''
    const chainId = this.state.chainId || networks[0]?.id || ''
    const supportsAlchemy = Boolean(alchemyNetwork(Number(chainId)))
    const alchemyEnabled = externalServiceEnabled(this.store('main.externalServices'), 'alchemy')
    const source =
      (!supportsAlchemy || !alchemyEnabled) && this.state.source === 'alchemy'
        ? 'activity'
        : this.state.source
    const network = networks.find(({ id }) => id === Number(chainId))
    const scope = accounts.includes(account) && network ? { account, chainId: Number(chainId), source } : null
    const results = scope && (
      <TokenResults
        key={`${account}:${chainId}:${source}`}
        scope={scope}
        hideBalances={this.store('selected.hideBalances')}
        networkName={network.name}
      />
    )
    return (
      <div className='customTokensPage tokenDiscovery'>
        <h1>Find tokens</h1>
        <div className='tokenDiscoveryFields'>
          <label>
            <span>Account</span>
            <select
              className='wrenInput'
              value={accounts.includes(account) ? account : ''}
              onChange={({ target }) => this.setState({ account: target.value })}
            >
              <option value='' disabled>
                Select account
              </option>
              {accounts.map((address) => (
                <option key={address} value={address}>
                  {saved[address].name || address}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Network</span>
            <select
              className='wrenInput'
              value={network ? chainId : ''}
              onChange={({ target }) => this.setState({ chainId: target.value })}
            >
              <option value='' disabled>
                Select network
              </option>
              {networks.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Look in</span>
            <select
              className='wrenInput'
              value={source}
              onChange={({ target }) => this.setState({ source: target.value })}
            >
              <option value='activity'>Recent activity</option>
              <option value='catalog'>Token catalog</option>
              {supportsAlchemy ? (
                <option value='alchemy' disabled={!alchemyEnabled}>
                  Alchemy
                </option>
              ) : null}
            </select>
          </label>
        </div>
        {source !== 'alchemy' ? (
          <p>
            {source === 'activity'
              ? 'Incoming transfers seen by Wren in the past 7 days.'
              : 'Checks tokens in Wren’s catalog through your RPC.'}
          </p>
        ) : null}
        {scope && (source === 'alchemy' ? <AlchemyKey>{results}</AlchemyKey> : results)}
        {!scope && <p>Choose a saved account and a connected network.</p>}
      </div>
    )
  }
}

export default Restore.connect(FindTokens)
