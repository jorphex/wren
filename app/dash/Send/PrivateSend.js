import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { isAddress, ZeroAddress } from 'ethers'
import emptyPrivacyPools from 'url:../../../asset/ui/wren-empty-privacy-pools-v1.png'
import AssetMark from '../../../resources/Components/AssetMark'
import Dropdown from '../../../resources/Components/Dropdown'
import Icon from '../../../resources/Components/Icon'
import useCopiedMessage from '../../../resources/Hooks/useCopiedMessage'
import link from '../../../resources/link'
import { NATIVE_CURRENCY } from '../../../resources/constants'
import {
  privacyPoolAmountLimit,
  privacyPoolDecimals,
  privacyPoolUsdcAddresses,
  shieldAmountError
} from '../../../resources/domain/privacyPoolAmounts'
import {
  privacyPoolChainNames,
  privacyPoolFinalityUnavailable
} from '../../../resources/domain/privacyPoolMessages'
import { isWatchOnlyAccountType } from '../../../resources/domain/signer'
import { parseTokenDecimalAmount } from '../../../resources/domain/token/amount'
import { isNetworkConnected } from '../../../resources/utils/chains'
import { compactAccountAddress } from '../Accounts/address'
import RecipientPicker from './RecipientPicker'

const chains = privacyPoolChainNames
const poolAssets = ['ETH', 'USDC']
const amountPresets = {
  ETH: ['0.01', '0.1', '1', '10', '100'],
  USDC: ['20', '100', '1000', '5000', '10000']
}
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
  confirm: 'Continue in Wren.',
  recover: 'Review the public recovery in Wren.',
  redeem: 'Review the redemption in Wren.',
  refresh: 'Checking your shielded balance…'
}
const shieldProgress = {
  preparing: 'Preparing deposit…',
  setup: 'Approve the wallet setup requests in Wren.',
  'token-approval': 'Approve USDC access in Wren.',
  deposit: 'Review the deposit in Wren.',
  confirming: 'Waiting for deposit confirmation…'
}
const unavailable = 'Privacy Pools is temporarily unavailable. Check your connection and try again.'
const name = (account) => account.name || account.ensName || compactAccountAddress(account.id)
const canRequestPayment = (balance) => Number(balance.availableInOnePayment ?? balance.screened) > 0

function shieldDisplay(value, markApproximate = false) {
  const [whole, fraction = ''] = value.split('.')
  const visible = fraction.slice(0, 4).replace(/0+$/, '')
  const truncated = /[1-9]/.test(fraction.slice(4))
  if (whole === '0' && !visible && truncated) return '<0.0001'
  const prefix = markApproximate && truncated ? '≈' : ''
  return prefix + (visible ? `${whole}.${visible}` : whole)
}

function Button({ children, variant = 'Secondary', large = false, compact = false, ...props }) {
  return (
    <button
      className={`wrenControl wrenControl${variant}${large ? ` wrenControlLarge${variant === 'Primary' ? ' wrenHeroPrimary' : ''}` : ''}${compact ? ' wrenControlCompact' : ''}`}
      type='button'
      {...props}
    >
      {children}
    </button>
  )
}

function ConfirmedReceipt({ hash }) {
  const [copied, copyHash] = useCopiedMessage(hash)
  return (
    <details className='privateSendReceipt'>
      <summary>
        <span>Transaction confirmed</span>
        <Icon name='chevron-right' size={16} />
      </summary>
      <div className='privateSendReceiptRow'>
        <code>{hash}</code>
        <Button compact variant='Ghost' aria-label='Copy transaction hash' onClick={copyHash}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      {copied ? (
        <span className='sendRowHint' role='status'>
          Transaction hash copied
        </span>
      ) : null}
    </details>
  )
}

function BalanceView({
  account,
  assetMark,
  balanceRegion,
  busy,
  canCheck,
  canPay,
  chainId,
  changeScreen,
  checkingPayment,
  funded,
  hasFunds,
  hasPendingScreening,
  needsSync,
  pendingScreening,
  quantity,
  refreshing,
  run,
  screeningLabel,
  secondaryAction,
  setChainId,
  showRecoveryAction,
  showScreeningAction,
  unlocked,
  unreadable,
  view
}) {
  const loadingBalance = !view || busy === 'refresh' || (checkingPayment && needsSync)
  return (
    <>
      <section className='sendAssetList' aria-label='Shielded balance' ref={balanceRegion} tabIndex={-1}>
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
                {Number(balance.screened) > 0 && !canRequestPayment(balance) ? (
                  <span>Payout unavailable</span>
                ) : null}
              </span>
              <span className='sendAssetBalance'>
                <strong>{quantity(balance.screened, balance.asset)}</strong>
                <span>Screened</span>
              </span>
            </div>
          ))
        ) : loadingBalance ? (
          <p className='privateSendBalanceStatus' role='status'>
            Checking shielded balance…
          </p>
        ) : unlocked && view.synced ? (
          <div className='privateSendEmptyState'>
            <img className='privateSendEmptyArt' src={emptyPrivacyPools} alt='' aria-hidden='true' />
            <strong>Nothing shielded yet.</strong>
            <span>Shield ETH or USDC to make private payments.</span>
          </div>
        ) : (
          <p className='privateSendBalanceStatus'>
            {unlocked
              ? 'Refresh to check your shielded balance.'
              : 'Approve a signature to open this wallet’s shielded balance.'}
          </p>
        )}
      </section>
      {pendingScreening ? (
        <p className='sendRowHint'>Privacy Pools reviews deposits before you can send or unshield them.</p>
      ) : null}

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
            {showScreeningAction || showRecoveryAction ? (
              <div className='privateSendActions' role='group' aria-label='Balance actions'>
                {showScreeningAction ? (
                  <Button compact aria-live='polite' disabled={!canCheck} onClick={() => run('refresh')}>
                    {screeningLabel}
                  </Button>
                ) : null}
                {showRecoveryAction ? (
                  <Button compact disabled={Boolean(busy)} onClick={() => changeScreen('recover')}>
                    Recover funds
                  </Button>
                ) : null}
              </div>
            ) : null}
            <details className='privateSendBalanceDetails'>
              <summary>
                Balance details <Icon name='chevron-right' size={16} />
              </summary>
              <p>
                Controlled by {name(account)} <code>{account.id}</code>
              </p>
              {funded.map((balance) => (
                <div key={balance.asset}>
                  {Number(balance.availableInOnePayment) > 0 &&
                  balance.availableInOnePayment !== balance.screened ? (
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
                {!needsSync && !hasPendingScreening && !checkingPayment ? (
                  <Button disabled={!canCheck} onClick={() => run('refresh')}>
                    {refreshing ? 'Checking balance…' : 'Refresh'}
                  </Button>
                ) : null}
                <Button disabled={Boolean(busy)} onClick={() => run('lock')}>
                  Lock
                </Button>
              </div>
            </details>
          </div>
        </>
      ) : null}
    </>
  )
}

function RecoverView({
  account,
  canAct,
  quantity,
  recoverable,
  redeemable,
  run,
  selectedNote,
  setNoteId,
  view
}) {
  return (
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
          {selectedNote?.returnsShares ? (
            <p className='sendRowHint'>
              Returns pp{selectedNote.asset} shares. Redeem them here for{' '}
              {selectedNote.asset === 'ETH' ? 'WETH' : 'USDC'}.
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
            <summary>
              <span>{quantity(view.sharesToRedeem[symbol], 'pp' + symbol)} to redeem</span>
              <Icon name='chevron-right' size={16} />
            </summary>
            <div className='privateSendActions'>
              <Button disabled={!canAct} onClick={() => run('redeem', { asset: symbol, mode: 'underlying' })}>
                Redeem to {underlying}
              </Button>
              <Button disabled={!canAct} onClick={() => run('redeem', { asset: symbol, mode: 'aToken' })}>
                Redeem to Aave {underlying}
              </Button>
            </div>
          </details>
        )
      })}
    </>
  )
}

function PoolAccount({
  account,
  accounts,
  addressBook,
  chainId,
  hideBalances,
  online,
  publicBalances,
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
  const [shieldInfo, setShieldInfo] = useState(null)
  const [shieldCheck, setShieldCheck] = useState(0)
  const [stage, setStage] = useState('')
  const alive = useRef(false)
  const running = useRef(false)
  const heading = useRef(null)
  const balanceRegion = useRef(null)
  const recipientInput = useRef(null)
  const route = choosingRecipient ? 'recipient' : screen
  const previousScreen = useRef(route)
  const scope = { account: account.id, chainId }
  const {
    asset = lastAsset,
    amount = '',
    recipient = '',
    addFeeOnTop = true,
    useMax = false
  } = drafts[screen] || {}

  useEffect(() => {
    const onProgress = (event, stage, wallet, chain) => {
      if (event === 'privacyPoolProgress' && wallet === account.id && chain === chainId) {
        setStage(stage)
      }
    }
    link.on('flex', onProgress)
    return () => link.off('flex', onProgress)
  }, [account.id, chainId])

  useEffect(() => {
    if (previousScreen.current !== route && route !== 'recipient') {
      if (previousScreen.current === 'recipient') recipientInput.current?.focus()
      else if (route === 'balance') balanceRegion.current?.focus()
      else heading.current?.focus()
    }
    previousScreen.current = route
  }, [route])

  function updateDraft(fields) {
    setDrafts((current) => ({ ...current, [screen]: { asset, ...current[screen], ...fields } }))
    if (screen === 'shield') setError('')
  }

  function changeScreen(next) {
    if (next === 'shield') setShieldCheck((check) => check + 1)
    if (
      (next === 'send' || next === 'unshield') &&
      !drafts[next] &&
      !balances.some((balance) => balance.asset === lastAsset && canRequestPayment(balance))
    ) {
      const nextBalance = balances.find(canRequestPayment)
      if (nextBalance) setLastAsset(nextBalance.asset)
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
    setStage(action === 'shield' ? 'preparing' : '')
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
        if (action === 'shield') setShieldCheck((check) => check + 1)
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
  const chainBalances = publicBalances.filter((balance) => balance.chainId === chainId)
  const ethBalance = chainBalances.find((balance) => balance.address === NATIVE_CURRENCY)?.balance
  const usdcBalance =
    asset === 'USDC'
      ? chainBalances.find(
          (balance) => balance.address.toLowerCase() === privacyPoolUsdcAddresses[chainId].toLowerCase()
        )?.balance
      : undefined
  const shieldKey = `${asset}:${shieldCheck}:${ethBalance ?? ''}:${usdcBalance ?? ''}`
  const checkedShield = shieldInfo?.key === shieldKey && online ? shieldInfo.info : undefined
  useEffect(() => {
    if (!shielding || !online) return
    let current = true
    const complete = async (result) => {
      if (!current) return
      // Successful replies are validated in main. The bridge wraps missing replies in empty containers.
      const info = typeof result?.balance === 'string' ? result : null
      setShieldInfo({ key: shieldKey, info })
      if (asset !== 'ETH' || !info?.hasGasBalance || info.minimum === null) return
      const { balance, minimum, setupApprovals } = info
      const maximum = await link
        .invoke(
          'privacyPools:shieldMaximum',
          { account: account.id, chainId },
          { balance, minimum, setupApprovals }
        )
        .catch(() => null)
      if (current && typeof maximum === 'string') {
        setShieldInfo({ key: shieldKey, info: { ...info, suggestedMaximum: maximum } })
      }
    }
    link
      .invoke('privacyPools:shieldInfo', { account: account.id, chainId, asset })
      .then(complete, () => complete(null))
    return () => {
      current = false
    }
  }, [account.id, asset, chainId, online, shieldKey, shielding])

  const recovering = screen === 'recover'
  const unlocked = view?.unlocked
  const needsSync = unlocked && !view.synced
  const connected = online && view?.supported
  const canCheck = connected && !busy
  const canAct = canCheck && view?.synced
  const checkingPayment = ['checking', 'finalizing', 'finality-unavailable'].includes(view?.relay)
  const retryPayment = view?.relay === 'retry'
  const previousPayment = checkingPayment || retryPayment
  const showPaymentStatus = previousPayment && (!recovering || Boolean(error))
  const unreadable = view?.relay === 'unreadable'
  const canPay = canAct && services && !previousPayment && !unreadable
  const balances = view?.balances || []
  const hasFunds = balances.some(canRequestPayment)
  const pendingScreening = balances.some((balance) => Number(balance.pending) > 0)
  const hasPendingScreening = services && pendingScreening && !previousPayment && !unreadable
  const checkScreening = hasPendingScreening && !hasFunds
  const refreshFirst = checkingPayment || needsSync || checkScreening
  const funded = balances.filter((balance) =>
    [balance.screened, balance.pending, balance.rejected].some((value) => Number(value) > 0)
  )
  const assetBalance = balances.find((balance) => balance.asset === asset)
  const paymentLimit = assetBalance ? assetBalance.availableInOnePayment : '0'
  const destinationAddress = screen === 'send' ? recipient.trim() : destination
  const decimals = privacyPoolDecimals(asset)
  const value = parseTokenDecimalAmount(amount, decimals)
  const limit = parseTokenDecimalAmount(paymentLimit, decimals)
  let amountError
  if (shielding) {
    if (checkedShield && (amount || checkedShield.minimum === null)) {
      amountError = shieldAmountError(asset, amount, checkedShield)
    }
  } else if (amount) {
    if (!value || value > privacyPoolAmountLimit) amountError = `Enter a valid ${asset} amount.`
    else if (limit === 0n) amountError = `No spendable ${asset}.`
    else if (limit !== undefined && value > limit) amountError = 'Exceeds the single-payment limit.'
  }
  const maxAmount = shielding ? checkedShield?.suggestedMaximum : paymentLimit
  const canUseMax = shielding
    ? Boolean(checkedShield && !shieldAmountError(asset, maxAmount, checkedShield))
    : Boolean(limit && limit <= privacyPoolAmountLimit)
  const validRecipient =
    /^0x[\da-f]{40}$/i.test(destinationAddress) &&
    isAddress(destinationAddress) &&
    destinationAddress !== ZeroAddress
  const recipientError = screen === 'send' && destinationAddress && !validRecipient
  const validDraft = Boolean(value && !amountError && (shielding ? checkedShield : validRecipient))
  const quantity = (value, symbol) => (hideBalances ? '••••' : value) + ' ' + symbol
  const recoverable = view?.recoverable || []
  const redeemable = poolAssets.filter((symbol) => Number(view?.sharesToRedeem?.[symbol]) > 0)
  const poolStats = services && view?.poolStats?.find((row) => row.asset === asset)
  const selectedNote =
    recoverable.length === 1 ? recoverable[0] : recoverable.find((note) => note.id === noteId)
  const showScreeningAction = hasPendingScreening && hasFunds
  const showRecoveryAction = unreadable || recoverable.length > 0 || redeemable.length > 0

  function review(event) {
    event.preventDefault()
    if (home || recovering || choosingRecipient || !canPay || !validDraft) return
    if (shielding) return run('shield', { asset, amount })
    return run('quote', {
      asset,
      amount,
      recipient: destinationAddress,
      purpose: screen,
      addFeeOnTop,
      ...(useMax ? { useMax } : {})
    })
  }

  const mainAction = hasFunds ? 'send' : 'shield'
  const secondaryAction = hasFunds || checkScreening ? 'shield' : 'send'
  const assetMark = (symbol) => ({
    symbol,
    native: symbol === 'ETH',
    primaryColor: chainId === 1 ? 'wren-chain-ethereum' : 'wren-chain-base',
    artworkKey: symbol === 'USDC' ? 'base-yvusdc-h' : undefined
  })
  const paymentHint =
    paymentLimit === null
      ? 'Payment limit unavailable.'
      : quantity(paymentLimit, asset) + ' from one deposit, incl. fee'
  const refreshing = busy === 'refresh'
  const paymentCheckLabel = refreshing ? 'Checking payment…' : 'Check payment status'
  const paymentStatus = {
    retry: 'The previous quote expired. Review a new quote for the same payment.',
    finalizing: 'Waiting for network finality.',
    'finality-unavailable': privacyPoolFinalityUnavailable
  }[view?.relay]
  const screeningLabel = refreshing ? 'Checking screening…' : 'Check screening'
  const refreshLabel = refreshing ? 'Checking balance…' : 'Refresh balance'
  const activeProgress = busy === 'shield' && shieldProgress[stage]
  const busyMessage = activeProgress || (refreshing && home ? '' : progress[busy])
  const actionError = error && error !== amountError && !showPaymentStatus ? error : ''
  const actionFeedback =
    busyMessage || status || actionError ? (
      <div className='privateSendFeedback'>
        {busyMessage ? (
          <p className={activeProgress ? 'privateSendProgress' : 'sendRowHint'} role='status'>
            {busyMessage}
          </p>
        ) : null}
        {status ? (
          <p className='sendRowHint' role='status'>
            {status}
          </p>
        ) : null}
        {actionError ? (
          <p className='sendComposerError' role='alert'>
            {actionError}
          </p>
        ) : null}
      </div>
    ) : null
  const amountFeedback = amountError ? (
    <span className='sendAmountError' id='pool-amount-error' role='alert'>
      {amountError}
    </span>
  ) : null

  const syncIfNeeded = useEffectEvent((result) => {
    if (online && result?.unlocked && !result.synced) void run('refresh')
  })

  useEffect(() => {
    alive.current = true
    let current = true
    link.invoke('privacyPools:view', { account: account.id, chainId }).then(
      (result) => {
        if (!current || running.current) return
        setView(result)
        syncIfNeeded(result)
      },
      () => {
        if (current) setError(unavailable)
      }
    )
    return () => {
      current = false
      alive.current = false
    }
  }, [account.id, chainId, online])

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
          onClose={() => setChoosingRecipient(false)}
          onSelect={(address) => {
            updateDraft({ recipient: address })
            setChoosingRecipient(false)
          }}
        />
      ) : (
        <div className='sendLedger'>
          {!shielding ? actionFeedback : null}
          {showPaymentStatus ? (
            <div className='privateSendActions'>
              <p className='sendRowHint' role={error ? 'alert' : 'status'}>
                {error || paymentStatus || 'Check the previous payment before sending again.'}
              </p>
              {retryPayment ? (
                <Button disabled={!canAct || !services} onClick={() => run('retry')}>
                  Review retry
                </Button>
              ) : !home ? (
                <Button disabled={!canCheck} onClick={() => run('refresh')}>
                  {paymentCheckLabel}
                </Button>
              ) : null}
            </div>
          ) : null}
          {view?.relay === 'settled' ? (
            <p className='sendRowHint' role='status'>
              Check the previous payout before sending again.
            </p>
          ) : null}
          {confirmed ? <ConfirmedReceipt hash={confirmed} /> : null}
          {!online ? (
            <p className='sendRowHint' role='status'>
              Connect {chains[chainId]} in Networks to use Privacy Pools.
            </p>
          ) : null}
          {view && !view.supported ? (
            <p className='sendRowHint' role='status'>
              Select a Wren software wallet to use Privacy Pools.
            </p>
          ) : null}
          {unlocked && !services ? (
            <p className='sendComposerError sendComposerNotice' role='status'>
              Privacy Pools services are paused. Public recovery is available.
            </p>
          ) : null}

          {home ? (
            <BalanceView
              account={account}
              assetMark={assetMark}
              balanceRegion={balanceRegion}
              busy={busy}
              canCheck={canCheck}
              canPay={canPay}
              chainId={chainId}
              changeScreen={changeScreen}
              checkingPayment={checkingPayment}
              funded={funded}
              hasFunds={hasFunds}
              hasPendingScreening={hasPendingScreening}
              needsSync={needsSync}
              pendingScreening={pendingScreening}
              quantity={quantity}
              refreshing={refreshing}
              run={run}
              screeningLabel={screeningLabel}
              secondaryAction={secondaryAction}
              setChainId={setChainId}
              showRecoveryAction={showRecoveryAction}
              showScreeningAction={showScreeningAction}
              unlocked={unlocked}
              unreadable={unreadable}
              view={view}
            />
          ) : recovering ? (
            <RecoverView
              account={account}
              canAct={canAct}
              quantity={quantity}
              recoverable={recoverable}
              redeemable={redeemable}
              run={run}
              selectedNote={selectedNote}
              setNoteId={setNoteId}
              view={view}
            />
          ) : (
            <>
              {shielding ? (
                <p className='sendRowHint'>
                  From public wallet <strong>{name(account)}</strong>{' '}
                  <code title={account.id}>{compactAccountAddress(account.id)}</code>
                </p>
              ) : null}
              <div>
                <div aria-label='Asset' className='wrenSegmented wrenInsetChoices' role='group'>
                  {poolAssets.map((symbol) => (
                    <button
                      type='button'
                      key={symbol}
                      aria-pressed={asset === symbol}
                      disabled={Boolean(busy)}
                      onClick={() => {
                        setLastAsset(symbol)
                        updateDraft({ asset: symbol, useMax: false })
                      }}
                    >
                      {symbol}
                    </button>
                  ))}
                </div>
              </div>
              <div
                className={`sendLedgerRow sendInputRow sendAmountRow${amountError ? ' sendRowError' : ''}`}
              >
                <label className='sendRowLabel' htmlFor='pool-amount'>
                  {shielding ? 'Amount to shield' : addFeeOnTop ? 'Recipient amount' : 'Amount including fee'}
                </label>
                <span className={`sendInputWrap wrenInputGroup${amountError ? ' wrenInputGroupError' : ''}`}>
                  <input
                    aria-describedby={`pool-amount-hint${amountError ? ' pool-amount-error' : ''}`}
                    aria-invalid={amountError ? true : undefined}
                    autoComplete='off'
                    className='sendAmountInput wrenInput'
                    id='pool-amount'
                    disabled={Boolean(busy)}
                    inputMode='decimal'
                    maxLength={40}
                    placeholder='0.00'
                    value={amount}
                    onChange={(event) => updateDraft({ amount: event.target.value, useMax: false })}
                  />
                  <span className='sendAmountSymbol'>{asset}</span>
                  <button
                    className='sendMaxAction wrenControl wrenControlGhost wrenCommandLabel wrenControlCompact'
                    disabled={!canPay || !canUseMax}
                    onClick={() =>
                      updateDraft(
                        shielding
                          ? { amount: maxAmount }
                          : { amount: maxAmount, addFeeOnTop: false, useMax: true }
                      )
                    }
                    title={shielding ? undefined : 'Use the single-payment limit including the fee'}
                    type='button'
                  >
                    Use Max
                  </button>
                </span>
                <span className='sendRowHint poolAmountHints'>
                  <span aria-label='Quick amounts' className='poolAmountPresets' role='group'>
                    {amountPresets[asset].map((value) => (
                      <button
                        aria-label={`${value} ${asset}`}
                        className='wrenControl wrenControlSecondary wrenControlCompact'
                        disabled={Boolean(busy)}
                        key={value}
                        onClick={() => updateDraft({ amount: value, useMax: false })}
                        type='button'
                      >
                        {Number(value) >= 1000 ? `${Number(value) / 1000}k` : value}
                      </button>
                    ))}
                  </span>
                  {shielding ? (
                    <>
                      {amountFeedback}
                      <span className='sendAmountHints' id='pool-amount-hint'>
                        {checkedShield ? (
                          <span className='poolShieldLimits'>
                            <span title={hideBalances ? undefined : `${checkedShield.balance} ${asset}`}>
                              Balance{' '}
                              <strong>{hideBalances ? '••••' : shieldDisplay(checkedShield.balance)}</strong>
                            </span>
                            {checkedShield.minimum ? (
                              <span title={`${checkedShield.minimum} ${asset}`}>
                                Min <strong>{shieldDisplay(checkedShield.minimum, true)}</strong>
                              </span>
                            ) : null}
                            {canUseMax && !hideBalances && asset === 'ETH' ? (
                              <span
                                className='poolShieldMax'
                                title={`Estimated maximum after gas · ${maxAmount} ETH`}
                              >
                                Est. max <strong>{shieldDisplay(maxAmount)}</strong>
                              </span>
                            ) : null}
                          </span>
                        ) : checkedShield === null ? (
                          <>
                            <span>Couldn’t load balance and limits.</span>
                            <Button
                              compact
                              variant='Ghost'
                              onClick={() => setShieldCheck((check) => check + 1)}
                            >
                              Retry
                            </Button>
                          </>
                        ) : online ? (
                          <span role='status'>Checking balance and limits…</span>
                        ) : null}
                      </span>
                      {poolStats ? (
                        <span>
                          {depositCount.format(poolStats.deposits)} total{' '}
                          {poolStats.deposits === 1 ? 'deposit' : 'deposits'}
                          {' · '}
                          {poolAmount.format(Number(poolStats.balance))} {asset} in pool
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <span className='sendAmountHints'>
                      {amountFeedback}
                      <span id='pool-amount-hint'>
                        {useMax && paymentLimit !== null
                          ? `Using max for one payment (${quantity(paymentLimit, asset)}, fee included).`
                          : paymentHint}
                      </span>
                    </span>
                  )}
                </span>
                {!shielding ? (
                  <label className='privateSendFeeOption'>
                    <input
                      type='checkbox'
                      checked={addFeeOnTop}
                      disabled={Boolean(busy)}
                      onChange={(event) => updateDraft({ addFeeOnTop: event.target.checked, useMax: false })}
                    />
                    <span className='privateSendCheckbox' aria-hidden='true'>
                      {addFeeOnTop ? <Icon name='check' size={12} /> : null}
                    </span>
                    Add fee on top
                  </label>
                ) : null}
              </div>
              {shielding &&
              checkedShield?.minimum &&
              (checkedShield.setupApprovals > 0 || asset === 'USDC') ? (
                <p className='sendRowHint'>
                  {checkedShield.setupApprovals === 1 && 'One wallet setup approval before deposit. '}
                  {checkedShield.setupApprovals === 2 && 'Two wallet setup approvals before deposit. '}
                  {asset === 'USDC' && 'USDC may need a token approval.'}
                </p>
              ) : null}
              {shielding ? actionFeedback : null}
              {screen === 'send' ? (
                <div className={`sendLedgerRow sendInputRow${recipientError ? ' sendRowError' : ''}`}>
                  <label className='sendRowLabel' htmlFor='pool-recipient'>
                    Recipient address
                  </label>
                  <span
                    className={`sendInputWrap wrenInputGroup${recipientError ? ' wrenInputGroupError' : ''}`}
                  >
                    <input
                      ref={recipientInput}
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
                aria-live='polite'
                disabled={refreshFirst ? !canCheck : !canPay}
                onClick={() => (refreshFirst ? run('refresh') : changeScreen(mainAction))}
              >
                {checkingPayment
                  ? paymentCheckLabel
                  : needsSync
                    ? refreshLabel
                    : checkScreening
                      ? screeningLabel
                      : titles[mainAction]}
              </Button>
            ) : view ? (
              <Button
                variant='Primary'
                large
                disabled={!connected || Boolean(busy)}
                onClick={() => run('open')}
              >
                Open shielded balance
              </Button>
            ) : null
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
  publicBalances,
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
      publicBalances={publicBalances}
      renderSendMode={renderSendMode}
      services={services}
      setChainId={setChainId}
    />
  )
}
