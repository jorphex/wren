import { useEffect, useRef, useState } from 'react'
import { isAddress, ZeroAddress } from 'ethers'
import AssetMark from '../../../resources/Components/AssetMark'
import Dropdown from '../../../resources/Components/Dropdown'
import Icon from '../../../resources/Components/Icon'
import link from '../../../resources/link'
import { isWatchOnlyAccountType } from '../../../resources/domain/signer'
import { parseTokenDecimalAmount } from '../../../resources/domain/token/amount'
import { isNetworkConnected } from '../../../resources/utils/chains'
import { compactAccountAddress } from '../Accounts/address'
import RecipientPicker from './RecipientPicker'

const chains = { 1: 'Ethereum', 8453: 'Base' }
const poolAssets = ['ETH', 'USDC']
const networkOptions = Object.entries(chains).map(([id, text]) => ({ text, value: Number(id) }))
const lastNetworkByWallet = new Map()
const recoveryDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const depositCount = new Intl.NumberFormat()
const poolAmount = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 5 })
const titles = {
  balance: 'Shielded balance',
  send: 'Private Send',
  shield: 'Shield',
  unshield: 'Unshield',
  recover: 'Recover funds'
}
const progress = {
  open: 'Approve the unlock signature in Wren.',
  quote: 'Getting a payment quote…',
  retry: 'Getting a fresh quote…',
  confirm: 'Review the payment in the wallet panel.',
  shield: 'Review the deposit in Wren.',
  recover: 'Review the public recovery in Wren.',
  redeem: 'Review the redemption in Wren.',
  refresh: 'Checking your shielded balance…'
}
const unavailable = 'Privacy Pools is temporarily unavailable. Check your connection and try again.'
const name = (account) => account.ensName || account.name || compactAccountAddress(account.id)

function Button({ children, variant = 'Secondary', large = false, ...props }) {
  return (
    <button
      className={'wrenControl wrenControl' + variant + (large ? ' wrenControlLarge wrenHeroPrimary' : '')}
      type='button'
      {...props}
    >
      {children}
    </button>
  )
}

function PoolAccount({
  account,
  accounts,
  addressBook,
  chainId,
  hideBalances,
  online,
  renderSendMode,
  services,
  setChainId
}) {
  const [view, setView] = useState(null)
  const [screen, setScreen] = useState('balance')
  const [choosingRecipient, setChoosingRecipient] = useState(false)
  const [lastAsset, setLastAsset] = useState('ETH')
  const [drafts, setDrafts] = useState({})
  const [destination, setDestination] = useState(account.id)
  const [noteId, setNoteId] = useState('')
  const [busy, setOperation] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [confirmed, setConfirmed] = useState('')
  const alive = useRef(false)
  const running = useRef(false)
  const heading = useRef(null)
  const route = choosingRecipient ? 'recipient' : screen
  const previousScreen = useRef(route)
  const scope = { account: account.id, chainId }
  const { asset = lastAsset, amount = '', recipient = '', addFeeOnTop = true } = drafts[screen] || {}

  useEffect(() => {
    alive.current = true
    link.invoke('privacyPools:view', { account: account.id, chainId }).then(
      (result) => {
        if (alive.current) setView(result)
      },
      () => {
        if (alive.current) setError(unavailable)
      }
    )
    return () => {
      alive.current = false
    }
  }, [account.id, chainId])

  useEffect(() => {
    if (previousScreen.current !== route && route !== 'recipient') heading.current?.focus()
    previousScreen.current = route
  }, [route])

  function updateDraft(fields) {
    setDrafts((current) => ({ ...current, [screen]: { asset, ...current[screen], ...fields } }))
  }

  function changeScreen(next) {
    if (
      (next === 'send' || next === 'unshield') &&
      !drafts[next] &&
      !balances.some((balance) => balance.asset === lastAsset && Number(balance.available) > 0)
    ) {
      const spendable = balances.find((balance) => Number(balance.available) > 0)
      if (spendable) setLastAsset(spendable.asset)
    }
    setChoosingRecipient(false)
    setScreen(next)
    setNoteId('')
    setError('')
    setStatus('')
    setConfirmed('')
  }

  async function run(action, details) {
    if (running.current) return
    running.current = true
    setOperation(action)
    setError('')
    setStatus('')
    if (action !== 'refresh') setConfirmed('')
    try {
      let result = await link.invoke('privacyPools:action', { ...scope, action, ...details })
      if (!alive.current) return
      if (result.success && result.quote) {
        setOperation('confirm')
        result = await link.invoke('privacyPools:action', {
          ...scope,
          action: 'confirm',
          quoteId: result.quote.id
        })
        if (!alive.current) return
      }
      if (!result.success) {
        if (result.canceled) setStatus(result.error)
        else setError(result.error)
        const current = await link.invoke('privacyPools:view', scope)
        if (alive.current) {
          setView(current)
          if (!current.unlocked) {
            setDrafts({})
            setScreen('balance')
          }
        }
        return
      }
      setView(result.view)
      setNoteId('')
      if (!result.view.unlocked || result.hash) setDrafts({})
      if (!result.view.unlocked || (result.hash && screen !== 'recover')) changeScreen('balance')
      if (result.hash) setConfirmed(result.hash)
    } catch {
      if (alive.current) setError(unavailable)
    } finally {
      running.current = false
      if (alive.current) setOperation('')
    }
  }

  const home = screen === 'balance'
  const shielding = screen === 'shield'
  const recovering = screen === 'recover'
  const unlocked = view?.unlocked
  const connected = online && view?.supported
  const canCheck = connected && !busy
  const canAct = canCheck && view?.synced
  const checkingPayment = view?.relay === 'checking'
  const retryPayment = view?.relay === 'retry'
  const previousPayment = checkingPayment || retryPayment
  const showPaymentStatus = previousPayment && (!recovering || Boolean(error))
  const unreadable = view?.relay === 'unreadable'
  const canPay = canAct && services && !previousPayment && !unreadable
  const balances = view?.balances || []
  const hasFunds = balances.some((balance) => Number(balance.available) > 0)
  const checkScreening =
    services &&
    !hasFunds &&
    balances.some((balance) => Number(balance.pending) > 0) &&
    !previousPayment &&
    !unreadable
  const funded = balances.filter((balance) =>
    [balance.available, balance.pending, balance.rejected].some((value) => Number(value) > 0)
  )
  const assetBalance = balances.find((balance) => balance.asset === asset)
  const available = assetBalance?.available || '0'
  const paymentLimit = assetBalance?.availableInOnePayment || available
  const destinationAddress = screen === 'send' ? recipient.trim() : destination
  const validAmount = (parseTokenDecimalAmount(amount, asset === 'ETH' ? 18 : 6) || 0n) > 0n
  const validRecipient =
    /^0x[\da-f]{40}$/i.test(destinationAddress) &&
    isAddress(destinationAddress) &&
    destinationAddress !== ZeroAddress
  const recipientError = screen === 'send' && destinationAddress && !validRecipient
  const validDraft = validAmount && (shielding || validRecipient)
  const quantity = (value, symbol) => (hideBalances ? '••••' : value) + ' ' + symbol
  const recoverable = view?.recoverable || []
  const redeemable = poolAssets.filter((symbol) => Number(view?.sharesToRedeem?.[symbol]) > 0)
  const poolStats = services && view?.poolStats?.find((row) => row.asset === asset)
  const selectedNote =
    recoverable.length === 1 ? recoverable[0] : recoverable.find((note) => note.id === noteId)

  function review(event) {
    event.preventDefault()
    if (home || recovering || choosingRecipient || !canPay || !validDraft) return
    if (shielding) return run('shield', { asset, amount })
    return run('quote', { asset, amount, recipient: destinationAddress, purpose: screen, addFeeOnTop })
  }

  const mainAction = hasFunds ? 'send' : 'shield'
  const secondaryAction = hasFunds || checkScreening ? 'shield' : 'send'
  const assetMark = (symbol) => ({
    symbol,
    native: symbol === 'ETH',
    primaryColor: chainId === 1 ? 'wren-chain-ethereum' : 'wren-chain-base',
    artworkKey: symbol === 'USDC' ? 'base-yvusdc-h' : undefined
  })
  const paymentHint = quantity(paymentLimit, asset) + ' per payment incl. fee'

  return (
    <form
      aria-label='Privacy Pools'
      aria-busy={Boolean(busy)}
      className='sendComposer privateSend cardShow'
      onSubmit={review}
    >
      {home ? (
        <>
          {renderSendMode(Boolean(busy))}
          <div className='sendSourceAccount'>
            <span className='sendRowLabel'>Wallet</span>
            <strong>{name(account)}</strong>
          </div>
        </>
      ) : (
        <div className='privateSendHeader'>
          <Button
            variant='Ghost'
            disabled={Boolean(busy)}
            aria-label={choosingRecipient ? 'Back to ' + titles[screen] : 'Balance'}
            onClick={() => (choosingRecipient ? setChoosingRecipient(false) : changeScreen('balance'))}
          >
            <Icon name='back' size={17} />
          </Button>
          <h2 ref={heading} tabIndex={-1}>
            {choosingRecipient ? 'Choose recipient' : titles[screen]}
          </h2>
          <span className='sendRowHint'>{chains[chainId]}</span>
        </div>
      )}

      {choosingRecipient ? (
        <RecipientPicker
          accounts={accounts}
          addressBook={addressBook}
          currentAccount={account.id}
          onSelect={(address) => {
            updateDraft({ recipient: address })
            setChoosingRecipient(false)
          }}
        />
      ) : (
        <div className='sendLedger'>
          {busy && progress[busy] ? (
            <p className='sendRowHint' role='status'>
              {progress[busy]}
            </p>
          ) : null}
          {status ? (
            <p className='sendRowHint' role='status'>
              {status}
            </p>
          ) : null}
          {error && !showPaymentStatus ? (
            <p className='sendComposerError' role='alert'>
              {error}
            </p>
          ) : null}
          {showPaymentStatus ? (
            <div className='privateSendActions'>
              <p className='sendRowHint' role={error ? 'alert' : 'status'}>
                {error ||
                  (retryPayment
                    ? 'The previous quote expired. Review a new quote for the same payment.'
                    : 'Check the previous payment before sending again.')}
              </p>
              {retryPayment ? (
                <Button disabled={!canAct || !services} onClick={() => run('retry')}>
                  Review retry
                </Button>
              ) : (
                <Button disabled={!canCheck} onClick={() => run('refresh')}>
                  Check payment status
                </Button>
              )}
            </div>
          ) : null}
          {view?.relay === 'settled' ? (
            <p className='sendRowHint' role='status'>
              Check the previous payout before sending again.
            </p>
          ) : null}
          {confirmed ? (
            <details className='privateSendReceipt'>
              <summary>Transaction confirmed</summary>
              <code>{confirmed}</code>
            </details>
          ) : null}
          {!online ? (
            <p className='sendRowHint' role='status'>
              Connect {chains[chainId]} in Settings to use Privacy Pools.
            </p>
          ) : null}
          {view && !view.supported ? (
            <p className='sendRowHint' role='status'>
              Select a Wren software signer to use Privacy Pools.
            </p>
          ) : null}
          {unlocked && !services ? (
            <p className='sendComposerError sendComposerNotice' role='status'>
              Privacy Pools services are paused. Public recovery is available.
            </p>
          ) : null}

          {home ? (
            <>
              <section className='sendAssetList' aria-label='Shielded balance'>
                <div className='sendPickerSectionTitle privateSendBalanceHeading'>
                  <span>Shielded balance</span>
                  <Dropdown
                    label='Network'
                    options={networkOptions}
                    syncValue={chainId}
                    onChange={setChainId}
                    disabled={Boolean(busy)}
                  />
                </div>
                {view?.synced && funded.length ? (
                  funded.map((balance) => (
                    <div className='sendAssetOption privateSendBalanceRow' key={balance.asset}>
                      <AssetMark appearance='plain' asset={assetMark(balance.asset)} />
                      <span className='sendAssetIdentity'>
                        <strong>{balance.asset}</strong>
                        {Number(balance.pending) > 0 ? (
                          <span>{quantity(balance.pending, balance.asset)} pending screening</span>
                        ) : null}
                      </span>
                      <span className='sendAssetBalance'>
                        <strong>{quantity(balance.available, balance.asset)}</strong>
                        <span>Available</span>
                      </span>
                    </div>
                  ))
                ) : (
                  <p className='privateSendBalanceStatus'>
                    {unlocked
                      ? view.synced
                        ? 'Nothing shielded yet.'
                        : 'Refresh to check your shielded balance.'
                      : 'Approve a signature to open this wallet’s shielded balance.'}
                  </p>
                )}
              </section>

              {unlocked ? (
                <>
                  {unreadable ? (
                    <p className='sendComposerError sendComposerNotice' role='status'>
                      Wren could not read the previous payment record. Public recovery is available.
                    </p>
                  ) : null}
                  <div className='privateSendChoices' role='group' aria-label='Privacy Pools action'>
                    <Button
                      disabled={!canPay || (secondaryAction === 'send' && !hasFunds)}
                      onClick={() => changeScreen(secondaryAction)}
                    >
                      {titles[secondaryAction]}
                    </Button>
                    <Button disabled={!canPay || !hasFunds} onClick={() => changeScreen('unshield')}>
                      Unshield
                    </Button>
                  </div>
                  <div className='privateSendManagement'>
                    <details>
                      <summary>Balance details</summary>
                      <p>
                        Controlled by {name(account)} <code>{account.id}</code>
                      </p>
                      {funded.map((balance) => (
                        <div key={balance.asset}>
                          {balance.availableInOnePayment !== balance.available ? (
                            <p>
                              Largest payment from one deposit{' '}
                              {quantity(balance.availableInOnePayment, balance.asset)}
                            </p>
                          ) : null}
                          {Number(balance.rejected) > 0 ? (
                            <p>{quantity(balance.rejected, balance.asset)} available for public recovery</p>
                          ) : null}
                        </div>
                      ))}
                      <div className='privateSendActions'>
                        {!checkScreening && !checkingPayment ? (
                          <Button disabled={!canCheck} onClick={() => run('refresh')}>
                            Refresh
                          </Button>
                        ) : null}
                        <Button disabled={Boolean(busy)} onClick={() => run('lock')}>
                          Lock
                        </Button>
                      </div>
                    </details>
                    {unreadable || recoverable.length > 0 || redeemable.length > 0 ? (
                      <Button
                        variant='Ghost'
                        disabled={Boolean(busy)}
                        onClick={() => changeScreen('recover')}
                      >
                        Recover funds
                      </Button>
                    ) : null}
                  </div>
                </>
              ) : null}
            </>
          ) : recovering ? (
            <>
              {recoverable.length ? (
                <div className='sendLedgerRow sendFeeRow privateSendRecoveryRow'>
                  <span className='sendRowLabel'>Deposit</span>
                  <Dropdown
                    label='Deposit to recover'
                    disabled={!canAct}
                    syncValue={selectedNote?.id || ''}
                    onChange={setNoteId}
                    options={[
                      ...(recoverable.length > 1 ? [{ text: 'Choose a deposit', value: '' }] : []),
                      ...recoverable.map((note) => ({
                        text: [
                          quantity(note.amount, note.asset),
                          '…' + note.reference,
                          note.createdAt && recoveryDate.format(note.createdAt * 1000)
                        ]
                          .filter(Boolean)
                          .join(' · '),
                        value: note.id
                      }))
                    ]}
                  />
                  {selectedNote?.asset === 'USDC' ? (
                    <p className='sendRowHint'>
                      USDC deposits return as ppUSDC shares. You can redeem them here.
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className='sendRowHint'>There are no deposits to recover.</p>
              )}
              <p className='sendRowHint'>
                Recovery returns a full deposit to {name(account)} and publicly links it to that wallet.
              </p>
              {redeemable.map((symbol) => {
                const underlying = symbol === 'ETH' ? 'WETH' : 'USDC'
                return (
                  <details key={symbol}>
                    <summary>{quantity(view.sharesToRedeem[symbol], 'pp' + symbol)} to redeem</summary>
                    <div className='privateSendActions'>
                      <Button
                        disabled={!canAct}
                        onClick={() => run('redeem', { asset: symbol, mode: 'underlying' })}
                      >
                        Redeem to {underlying}
                      </Button>
                      <Button
                        disabled={!canAct}
                        onClick={() => run('redeem', { asset: symbol, mode: 'aToken' })}
                      >
                        Redeem to Aave {underlying}
                      </Button>
                    </div>
                  </details>
                )
              })}
            </>
          ) : (
            <>
              {shielding ? (
                <p className='sendRowHint'>
                  From public wallet <strong>{name(account)}</strong>{' '}
                  <code title={account.id}>{compactAccountAddress(account.id)}</code>
                </p>
              ) : null}
              <div className='sendLedgerRow sendAssetRow'>
                <span className='sendRowLabel'>Asset</span>
                <div aria-label='Asset' className='wrenSegmented wrenInsetChoices' role='group'>
                  {poolAssets.map((symbol) => (
                    <button
                      type='button'
                      key={symbol}
                      aria-pressed={asset === symbol}
                      disabled={Boolean(busy)}
                      onClick={() => {
                        setLastAsset(symbol)
                        updateDraft({ asset: symbol })
                      }}
                    >
                      {symbol}
                    </button>
                  ))}
                </div>
              </div>
              <div className='sendLedgerRow sendInputRow sendAmountRow'>
                <label className='sendRowLabel' htmlFor='pool-amount'>
                  {shielding ? 'Amount to shield' : addFeeOnTop ? 'Recipient amount' : 'Amount including fee'}
                </label>
                <span className='sendInputWrap wrenInputGroup'>
                  <input
                    autoComplete='off'
                    className='sendAmountInput wrenInput'
                    id='pool-amount'
                    disabled={Boolean(busy)}
                    inputMode='decimal'
                    maxLength={40}
                    placeholder='0.00'
                    value={amount}
                    onChange={(event) => updateDraft({ amount: event.target.value })}
                  />
                  <span className='sendAmountSymbol'>{asset}</span>
                </span>
                {shielding ? (
                  poolStats ? (
                    <span className='sendRowHint sendAmountHints'>
                      <span>
                        {depositCount.format(poolStats.deposits)} total{' '}
                        {poolStats.deposits === 1 ? 'deposit' : 'deposits'}
                        {' · '}
                        {poolAmount.format(Number(poolStats.balance))} {asset} in pool
                      </span>
                    </span>
                  ) : null
                ) : (
                  <>
                    <span className='sendRowHint'>{paymentHint}</span>
                    <label className='privateSendFeeOption'>
                      <input
                        type='checkbox'
                        checked={addFeeOnTop}
                        disabled={Boolean(busy)}
                        onChange={(event) => updateDraft({ addFeeOnTop: event.target.checked })}
                      />
                      <span className='privateSendCheckbox' aria-hidden='true'>
                        {addFeeOnTop ? <Icon name='check' size={12} /> : null}
                      </span>
                      Add fee on top
                    </label>
                  </>
                )}
              </div>
              {screen === 'send' ? (
                <div className={`sendLedgerRow sendInputRow${recipientError ? ' sendRowError' : ''}`}>
                  <label className='sendRowLabel' htmlFor='pool-recipient'>
                    Recipient address
                  </label>
                  <span
                    className={`sendInputWrap wrenInputGroup${recipientError ? ' wrenInputGroupError' : ''}`}
                  >
                    <input
                      autoComplete='off'
                      aria-describedby={recipientError ? 'pool-recipient-feedback' : undefined}
                      aria-invalid={recipientError || undefined}
                      className='sendRecipientInput wrenInput'
                      id='pool-recipient'
                      disabled={Boolean(busy)}
                      maxLength={255}
                      placeholder='Enter an address'
                      spellCheck={false}
                      value={recipient}
                      onChange={(event) => updateDraft({ recipient: event.target.value })}
                    />
                    <button
                      type='button'
                      aria-label='Choose recipient'
                      title='Choose recipient'
                      className='sendInlineAction'
                      disabled={Boolean(busy)}
                      onClick={() => setChoosingRecipient(true)}
                    >
                      <Icon name='contacts' size={16} />
                    </button>
                  </span>
                  {recipientError ? (
                    <span
                      className='sendRowHint sendRecipientFeedback'
                      id='pool-recipient-feedback'
                      role='alert'
                    >
                      Enter a valid 0x address or choose a saved recipient.
                    </span>
                  ) : null}
                </div>
              ) : null}
              {screen === 'unshield' ? (
                <div className='sendLedgerRow sendFeeRow'>
                  <span className='sendRowLabel'>Saved wallet</span>
                  <Dropdown
                    label='Saved wallet'
                    disabled={Boolean(busy)}
                    syncValue={destination}
                    onChange={setDestination}
                    options={accounts
                      .filter((wallet) => !isWatchOnlyAccountType(wallet.lastSignerType))
                      .map((wallet) => ({
                        text: name(wallet) + ' · ' + compactAccountAddress(wallet.id),
                        value: wallet.id
                      }))}
                  />
                </div>
              ) : null}
            </>
          )}
        </div>
      )}
      {!choosingRecipient ? (
        <div className='sendActionShelf'>
          {home ? (
            unlocked ? (
              <Button
                variant='Primary'
                large
                disabled={checkScreening ? !canCheck : !canPay}
                onClick={() => (checkScreening ? run('refresh') : changeScreen(mainAction))}
              >
                {checkScreening ? 'Check screening' : titles[mainAction]}
              </Button>
            ) : (
              <Button
                variant='Primary'
                large
                disabled={!connected || Boolean(busy)}
                onClick={() => run('open')}
              >
                Open shielded balance
              </Button>
            )
          ) : recovering ? (
            recoverable.length ? (
              <Button
                variant='Primary'
                large
                disabled={!canAct || !selectedNote}
                onClick={() => run('recover', { noteId: selectedNote.id })}
              >
                Review public recovery
              </Button>
            ) : null
          ) : (
            <Button disabled={!canPay || !validDraft} variant='Primary' large type='submit'>
              {shielding ? 'Review shield' : 'Review payment'}
            </Button>
          )}
        </div>
      ) : null}
    </form>
  )
}

export default function PrivateSend({
  account,
  accounts,
  addressBook,
  networks,
  hideBalances,
  services,
  renderSendMode
}) {
  const wallet = account.id.toLowerCase()
  const [chainId, setChainId] = useState(
    () =>
      lastNetworkByWallet.get(wallet) ??
      (isNetworkConnected(networks?.[1]) || !isNetworkConnected(networks?.[8453]) ? 1 : 8453)
  )
  useEffect(() => {
    lastNetworkByWallet.set(wallet, chainId)
  }, [wallet, chainId])
  return (
    <PoolAccount
      account={account}
      accounts={accounts}
      addressBook={addressBook}
      chainId={chainId}
      hideBalances={hideBalances}
      key={chainId}
      online={isNetworkConnected(networks?.[chainId])}
      renderSendMode={renderSendMode}
      services={services}
      setChainId={setChainId}
    />
  )
}
