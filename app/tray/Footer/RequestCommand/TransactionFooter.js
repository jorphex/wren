import BigNumber from 'bignumber.js'
import { DisplayCoinBalance } from '../../../../resources/Components/DisplayValue'
import Icon from '../../../../resources/Components/Icon'
import link from '../../../../resources/link'
import { parseRpcQuantity } from '../../../../resources/domain/transaction/quantity'
import { TransactionProgress } from './TxBar'

export function TransactionFooter({ presentation, className = '', children }) {
  const mode = presentation ? 'Status' : 'Review'
  return (
    <div className={`requestNotice requestNoticeTransaction requestNoticeTransaction${mode}${className}`}>
      <div className='requestNoticeInner'>
        {presentation ? <TransactionProgress presentation={presentation} /> : null}
        {children}
      </div>
    </div>
  )
}

export function TransactionApproval({
  approveLabel,
  declineLabel = 'Decline',
  approveDisabled,
  declineDisabled,
  declineWarning = true,
  focusDecline,
  signerLocked,
  onApprove,
  onDecline,
  children
}) {
  return (
    <div className='requestApprove requestApproveTransaction'>
      {children}
      <div className='requestActionButtons'>
        <button
          type='button'
          className='requestDecline'
          data-dialog-initial-focus={focusDecline ? '' : undefined}
          disabled={declineDisabled}
          onClick={onDecline}
        >
          <span className={`requestDeclineButton _txButton${declineWarning ? ' _txButtonBad' : ''}`}>
            <span>{declineLabel}</span>
          </span>
        </button>
        <button
          type='button'
          className={signerLocked ? 'requestSign headShake' : 'requestSign'}
          disabled={approveDisabled}
          onClick={onApprove}
        >
          <span className='requestSignButton _txButton'>{approveLabel}</span>
        </button>
      </div>
    </div>
  )
}

export function transactionReceiptFacts({
  chainId,
  receipt,
  confirmations,
  confirmationsAtReceipt,
  transactionData = {},
  nativeCurrency,
  isTestnet,
  pricesEnabled,
  feeLabel
}) {
  const facts = []
  if (typeof confirmations === 'number') {
    facts.push([
      'Confirmations',
      confirmations,
      confirmationsAtReceipt ? 'At receipt verification' : undefined
    ])
  }
  if (!receipt) return facts

  const gasUsed = parseRpcQuantity(receipt.gasUsed)
  const gasPrice = parseRpcQuantity(
    receipt.effectiveGasPrice ?? (parseInt(transactionData.type) < 2 ? transactionData.gasPrice : undefined)
  )
  const l1Fee = parseRpcQuantity(receipt.l1Fee)
  const fee =
    gasUsed !== undefined && gasPrice !== undefined
      ? BigNumber((gasUsed * gasPrice + (l1Fee ?? 0n)).toString())
      : undefined
  const decimals = nativeCurrency?.decimals ?? 18
  const usd = nativeCurrency?.usd?.price
  const value =
    fee && pricesEnabled && !isTestnet && Number.isFinite(usd) && usd > 0 ? (
      '$' + fee.shiftedBy(-decimals).multipliedBy(usd).toFixed(2, BigNumber.ROUND_HALF_UP)
    ) : fee && nativeCurrency?.symbol ? (
      <DisplayCoinBalance amount={fee} symbol={nativeCurrency.symbol} decimals={decimals} />
    ) : (
      'Unavailable'
    )
  const label = feeLabel || (chainId === 8453 && l1Fee === undefined ? 'Execution fee' : 'Network fee')
  facts.push(['Block', parseInt(receipt.blockNumber, 16)], [label, value])
  return facts
}

export function TransactionEvidence({
  hash,
  expected,
  chain,
  explorer,
  facts = [],
  actions,
  copied,
  onCopy,
  children
}) {
  return (
    <div className='txLifecycleEvidence'>
      {hash || facts.length ? (
        <dl className='txLifecycleFacts'>
          {hash ? (
            <div>
              <dt>{expected ? 'Expected tx hash' : 'Tx hash'}</dt>
              <dd title={hash}>{`${hash.slice(0, 6)}…${hash.slice(-4)}`}</dd>
            </div>
          ) : null}
          {facts.map(([label, value, title]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd title={title}>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className='txLifecycleActions'>
        {hash ? (
          <button
            type='button'
            aria-label='Copy hash'
            title='Copy transaction hash'
            className='wrenControl wrenControlSecondary txLifecycleAction txLifecycleActionIcon'
            onClick={() => {
              link.send('tray:copyTxHash', hash)
              onCopy()
            }}
          >
            <Icon name='copy' size={15} />
          </button>
        ) : null}
        {hash && explorer ? (
          <button
            type='button'
            aria-label='Open explorer'
            title='View transaction on explorer'
            className='wrenControl wrenControlSecondary txLifecycleAction txLifecycleActionIcon'
            onClick={() => link.send('tray:openExplorer', chain, hash)}
          >
            <Icon name='external' size={15} />
          </button>
        ) : null}
        {actions}
      </div>
      <span className='txLifecycleCopyStatus' role='status' aria-live='polite'>
        {copied ? (expected ? 'Expected transaction hash copied' : 'Transaction hash copied') : ''}
      </span>
      {children}
    </div>
  )
}
