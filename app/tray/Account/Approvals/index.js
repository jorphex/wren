import React from 'react'
import Restore from 'react-restore'
import emptyApprovals from 'url:../../../../asset/ui/wren-empty-approvals-v1.png'

import Icon from '../../../../resources/Components/Icon'
import useCopiedMessage from '../../../../resources/Hooks/useCopiedMessage'
import { formatTokenBaseUnitAmount } from '../../../../resources/domain/token/amount'
import { MAX_TOKEN_APPROVAL_REFRESH } from '../../../../resources/domain/tokenApprovalsLimits'
import { displayValueData } from '../../../../resources/utils/displayValue'
import link from '../../../../resources/link'
import HistoryLookup from '../HistoryLookup'

const rpc = (send) =>
  new Promise((resolve, reject) => {
    send((error, result) => (error ? reject(new Error(error)) : resolve(result)))
  })

const CopyAddress = ({ address, label }) => {
  const [copied, copy] = useCopiedMessage(address)
  return (
    <button
      type='button'
      className='tokenApprovalAddress'
      aria-label={`Copy ${label.toLowerCase()} address`}
      onClick={copy}
    >
      <span>{address}</span>
      <Icon name={copied ? 'check' : 'copy'} size={14} />
    </button>
  )
}

const metadataFor = (tokens, entry) => {
  const matches = tokens.filter(
    (token) => token.chainId === entry.chainId && token.address?.toLowerCase() === entry.token
  )
  const token = matches[0]
  if (
    !token ||
    matches.some((match) => match.decimals !== token.decimals) ||
    typeof token.symbol !== 'string' ||
    !token.symbol.trim() ||
    token.symbol.length > 24 ||
    /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(token.symbol) ||
    formatTokenBaseUnitAmount('0', token.decimals) === undefined
  )
    return undefined
  return token
}

const nftApproval = (entry) => entry.kind === 'nft-token' || entry.kind === 'nft-operator'
const tokenAmount = (amount, token) =>
  token ? `${formatTokenBaseUnitAmount(amount, token.decimals)} ${token.symbol}` : `${amount} base units`

const amountLabel = (entry, token) => {
  if (entry.status !== 'current')
    return { unchecked: 'Not checked', unavailable: 'Unavailable', 'network-off': 'Network off' }[
      entry.status
    ]
  if (entry.amount === '0') return 'None'
  if (entry.permit2?.expired) return 'Expired'
  if (nftApproval(entry)) return 'Approved'
  if (entry.amount === ((1n << (entry.kind === 'permit2' ? 160n : 256n)) - 1n).toString()) return 'Unlimited'
  return tokenAmount(entry.amount, token)
}

const Allowance = ({ entry, token, hidden }) => {
  const exact = amountLabel(entry, token)
  const [copied, copy] = useCopiedMessage(exact)
  const formatted =
    token && entry.status === 'current' && !['None', 'Unlimited', 'Expired'].includes(exact)
      ? displayValueData(entry.amount, { decimals: token.decimals }).ether()
      : undefined
  const shortened =
    formatted &&
    (formatted.displayUnit ||
      formatted.displayValue.replaceAll(',', '') !== formatTokenBaseUnitAmount(entry.amount, token.decimals))
  const summary = shortened
    ? `${formatted.approximationSymbol || '≈'} ${formatted.displayValue}${formatted.displayUnit?.shortName || ''} ${token.symbol}`
    : exact
  return (
    <div className='tokenApprovalLimit'>
      <span>
        {nftApproval(entry)
          ? 'Current permission'
          : entry.kind === 'permit2'
            ? 'App allowance'
            : 'Current allowance'}
      </span>
      <strong className={hidden ? '' : 'tokenApprovalAmount'}>
        {hidden ? (nftApproval(entry) ? 'Permission hidden' : 'Amount hidden') : summary}
      </strong>
      {!hidden && shortened ? (
        <details className='tokenApprovalExact'>
          <summary>Exact allowance</summary>
          <button
            type='button'
            className='tokenApprovalAmountCopy wrenControl wrenControlGhost'
            aria-label='Copy exact allowance'
            onClick={copy}
          >
            <span>{exact}</span>
            <Icon name={copied ? 'check' : 'copy'} size={14} />
          </button>
          <span className='tokenApprovalBaseUnits'>{entry.amount} base units</span>
          <span role='status' aria-live='polite'>
            {copied ? 'Copied' : ''}
          </span>
        </details>
      ) : null}
    </div>
  )
}

const Permit2Details = ({ entry, token, hidden }) => {
  const { permit2 } = entry
  if (!permit2 || entry.amount === '0') return null
  const date = new Date(permit2.expiration * 1000)
  return (
    <>
      <div className='tokenApprovalField tokenApprovalPermit2Detail'>
        <span>Expires</span>
        <span>
          {Number.isFinite(date.getTime())
            ? date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
            : `${permit2.expiration} Unix seconds`}
        </span>
      </div>
      {!hidden && !permit2.expired && permit2.availableAmount !== entry.amount ? (
        <div className='tokenApprovalField tokenApprovalPermit2Detail'>
          <span>Token limit</span>
          <span>
            {permit2.availableAmount === '0'
              ? 'Token approval required'
              : tokenAmount(permit2.availableAmount, token)}
          </span>
        </div>
      ) : null}
    </>
  )
}

export class Approvals extends React.Component {
  refreshRef = React.createRef()
  state = { entries: [], page: 0, busy: false, opening: '', error: '', loaded: false }
  operation = 0

  componentDidMount() {
    this.mounted = true
    void this.load(true)
    this.timer = setInterval(() => {
      if (!this.pending) void this.load(false)
    }, 15_000)
  }

  componentDidUpdate(previous) {
    if (previous.account !== this.props.account) {
      this.operation += 1
      this.pending = false
      this.setState({ entries: [], page: 0, opening: '', loaded: false }, () => void this.load(true))
    }
  }

  componentWillUnmount() {
    this.mounted = false
    this.operation += 1
    clearInterval(this.timer)
  }

  async load(refresh) {
    if (this.pending) {
      if (refresh) this.refreshAfterPending = true
      return
    }
    const operation = ++this.operation
    const account = this.props.account
    this.pending = true
    if (refresh) this.setState({ busy: true, error: '' })
    try {
      let entries = await rpc((done) => link.rpc('getTokenApprovals', account, done))
      if (!this.mounted || operation !== this.operation) return
      const page = Math.min(
        this.state.page,
        Math.max(0, Math.ceil(entries.length / MAX_TOKEN_APPROVAL_REFRESH) - 1)
      )
      if (refresh && entries.length) {
        const selected = entries.slice(
          page * MAX_TOKEN_APPROVAL_REFRESH,
          (page + 1) * MAX_TOKEN_APPROVAL_REFRESH
        )
        const checked = await rpc((done) =>
          link.rpc(
            'refreshTokenApprovals',
            account,
            selected.map(({ id }) => id),
            done
          )
        )
        entries = entries.map((entry) => checked.find(({ id }) => id === entry.id) || entry)
      }
      if (this.mounted && operation === this.operation) this.setState({ entries, page, loaded: true })
    } catch {
      if (this.mounted && operation === this.operation)
        this.setState({ error: 'Could not check approvals. Try again.', loaded: true })
    } finally {
      if (this.mounted && operation === this.operation) {
        this.pending = false
        this.setState({ busy: false })
        if (this.refreshAfterPending) {
          this.refreshAfterPending = false
          void this.load(true)
        }
      }
    }
  }

  async revoke(entry) {
    if (this.pending) return
    this.pending = true
    const operation = ++this.operation
    this.setState({ opening: entry.id, error: '' })
    try {
      const reference = await rpc((done) =>
        link.rpc('revokeTokenApproval', this.props.account, entry.id, done)
      )
      if (!this.mounted || operation !== this.operation) return
      link.send('nav:forward', 'panel', {
        view: 'requestView',
        data: { accountId: reference.account, requestId: reference.handlerId, step: 'confirm' }
      })
    } catch {
      if (this.mounted && operation === this.operation)
        this.setState({ error: 'Could not open revocation review. Refresh and try again.' })
    } finally {
      if (this.mounted && operation === this.operation) {
        this.pending = false
        this.setState({ opening: '' })
      }
    }
  }

  async forget() {
    if (this.pending) return
    this.pending = true
    const operation = ++this.operation
    this.setState({ busy: true, error: '' })
    let cleared = false
    try {
      await rpc((done) => link.rpc('clearTokenApprovals', this.props.account, done))
      if (this.mounted && operation === this.operation) {
        cleared = true
        this.setState({ entries: [], page: 0 })
      }
    } catch {
      if (this.mounted && operation === this.operation)
        this.setState({ error: 'Could not save the history change. Try again.' })
    } finally {
      if (this.mounted && operation === this.operation) {
        this.pending = false
        this.setState({ busy: false }, () => {
          if (cleared) this.refreshRef.current?.focus()
        })
      }
    }
  }

  render() {
    const { entries, page, busy, opening, error, loaded } = this.state
    const tokens = [
      this.store('main.balances', this.props.account),
      this.store('main.tokens.known', this.props.account),
      this.store('main.tokens.custom')
    ].flatMap((value) => (Array.isArray(value) ? value : []))
    const hidden = this.store('selected.hideBalances')
    const account = this.store('main.accounts', this.props.account) || {}
    const canRevoke =
      Boolean(account.signer) && this.store('main.signers', account.signer, 'type') !== 'watch'
    const pages = Math.ceil(entries.length / MAX_TOKEN_APPROVAL_REFRESH)
    const networks = Object.values(this.store('main.networks.ethereum') || {})
    return (
      <section className='accountViewScroll tokenApprovalsView' aria-label='Token approvals'>
        <div className='tokenApprovalsBody'>
          <header className='tokenApprovalsToolbar'>
            <span>Observed token approvals</span>
            <button
              type='button'
              ref={this.refreshRef}
              className='wrenControl wrenControlSecondary wrenControlLarge'
              disabled={busy || Boolean(opening)}
              onClick={() => void this.load(true)}
            >
              {busy ? 'Checking…' : 'Refresh'}
            </button>
          </header>
          <HistoryLookup
            account={this.props.account}
            key={this.props.account}
            networks={networks}
            approvals
            onFound={() => void this.load(true)}
          />
          {error ? (
            <p className='tokenApprovalsError' role='alert'>
              {error}
            </p>
          ) : null}
          {entries.length ? (
            <ol className='tokenApprovalsList'>
              {entries
                .slice(page * MAX_TOKEN_APPROVAL_REFRESH, (page + 1) * MAX_TOKEN_APPROVAL_REFRESH)
                .map((entry) => {
                  const nft = nftApproval(entry)
                  const token = nft ? undefined : metadataFor(tokens, entry)
                  const kindLabel =
                    entry.kind === 'nft-token'
                      ? 'NFT token approval'
                      : entry.kind === 'nft-operator'
                        ? 'NFT operator approval'
                        : entry.kind === 'permit2'
                          ? 'Permit2 allowance'
                          : 'ERC-20 approval'
                  const delegate = entry.kind === 'nft-operator' ? 'Operator' : 'Spender'
                  const networkName =
                    this.store('main.networks.ethereum', entry.chainId, 'name') || `Chain ${entry.chainId}`
                  return (
                    <li key={entry.id} className='tokenApprovalRow'>
                      <header>
                        <strong>
                          {token
                            ? `${token.symbol}${entry.kind === 'permit2' ? ' · Permit2' : ''}`
                            : kindLabel}
                        </strong>
                        <span>{networkName}</span>
                      </header>
                      <div className='tokenApprovalField'>
                        <span>{nft ? 'Collection' : 'Token'}</span>
                        <CopyAddress address={entry.token} label={nft ? 'Collection' : 'Token'} />
                      </div>
                      {entry.tokenId !== undefined ? (
                        <div className='tokenApprovalField'>
                          <span>Token ID</span>
                          <strong className='tokenApprovalId'>{entry.tokenId}</strong>
                        </div>
                      ) : null}
                      {entry.kind !== 'nft-token' || entry.status !== 'current' || entry.amount !== '0' ? (
                        <div className='tokenApprovalField'>
                          <span>
                            {entry.kind === 'nft-token' && entry.status !== 'current'
                              ? 'Observed spender'
                              : delegate}
                          </span>
                          <CopyAddress address={entry.spender} label={delegate} />
                        </div>
                      ) : null}
                      <Permit2Details entry={entry} token={token} hidden={hidden} />
                      <div className='tokenApprovalActions'>
                        <Allowance entry={entry} token={token} hidden={hidden} />
                        <button
                          type='button'
                          className='wrenControl wrenControlDanger wrenControlLarge'
                          aria-label={
                            entry.kind === 'permit2'
                              ? 'Revoke Permit2 allowance'
                              : `Revoke ${token?.symbol || (entry.kind ? kindLabel.replace(' approval', '') : 'token')} approval`
                          }
                          disabled={
                            busy ||
                            Boolean(opening) ||
                            !canRevoke ||
                            entry.status !== 'current' ||
                            entry.amount === '0' ||
                            entry.permit2?.expired
                          }
                          onClick={() => void this.revoke(entry)}
                        >
                          {opening === entry.id ? 'Opening…' : 'Revoke'}
                        </button>
                      </div>
                    </li>
                  )
                })}
            </ol>
          ) : error ? null : !loaded ? (
            <p className='tokenApprovalsEmpty' role='status'>
              Loading approvals…
            </p>
          ) : (
            <div className='tokenApprovalsEmpty tokenApprovalsEmptyState' role='status'>
              <img className='tokenApprovalsEmptyArt' src={emptyApprovals} alt='' aria-hidden='true' />
              <strong>No observed token approvals</strong>
              <span>Token spending permissions you grant will appear here.</span>
            </div>
          )}
          {pages > 1 ? (
            <nav className='tokenApprovalsPagination' aria-label='Approval pages'>
              <button
                type='button'
                className='wrenControl wrenControlSecondary wrenControlLarge'
                disabled={busy || Boolean(opening) || !page}
                onClick={() => this.setState({ page: page - 1 }, () => void this.load(true))}
              >
                Previous
              </button>
              <span>
                {page + 1} / {pages}
              </span>
              <button
                type='button'
                className='wrenControl wrenControlSecondary wrenControlLarge'
                disabled={busy || Boolean(opening) || page + 1 === pages}
                onClick={() => this.setState({ page: page + 1 }, () => void this.load(true))}
              >
                Next
              </button>
            </nav>
          ) : null}
          <details className='tokenApprovalsAbout'>
            <summary>About this list</summary>
            <p>
              Shows approvals Wren has observed through your RPCs. Older approvals or unused off-chain permits
              may not appear.
            </p>
            <p>Records are stored locally on this device. Forgetting them does not revoke on-chain access.</p>
            {entries.length ? (
              <button
                type='button'
                className='wrenControl wrenControlSecondary wrenControlLarge'
                disabled={busy || Boolean(opening)}
                onClick={() => void this.forget()}
              >
                Forget observed approvals
              </button>
            ) : null}
          </details>
        </div>
      </section>
    )
  }
}

export default Restore.connect(Approvals)
