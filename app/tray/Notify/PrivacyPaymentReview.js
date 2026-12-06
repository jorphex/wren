import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Cluster, ClusterBox } from '../../../resources/Components/Cluster'
import DialogSurface from '../../../resources/Components/DialogSurface'
import { DisplayValue } from '../../../resources/Components/DisplayValue'
import { ReviewDecisionAccount, ReviewDetails } from '../../../resources/Components/SigningReview'
import useCopiedMessage from '../../../resources/Hooks/useCopiedMessage'
import { privacyPoolChainNames } from '../../../resources/domain/privacyPoolMessages'
import { privacyPoolDecimals, privacyPoolUsdcAddresses } from '../../../resources/domain/privacyPoolAmounts'
import { parseTokenDecimalAmount } from '../../../resources/domain/token/amount'
import link from '../../../resources/link'
import AccountViewFrame from '../Account/AccountView'
import { TransactionReviewBody } from '../Account/Requests/TransactionRequest'
import {
  TransactionSummary,
  TransactionTransferOverview
} from '../Account/Requests/TransactionRequest/TxMainNew/overview'
import { TransactionRecipientRow } from '../Account/Requests/TransactionRequest/TxRecipient'
import { transactionLifecyclePresentation } from '../Footer/RequestCommand/TxBar'
import {
  transactionReceiptFacts,
  TransactionApproval,
  TransactionEvidence,
  TransactionFooter
} from '../Footer/RequestCommand/TransactionFooter'

function paymentProgress(status, network) {
  switch (status.phase) {
    case 'submitting':
      return {
        ...transactionLifecyclePresentation({ status: 'sending' }),
        title: 'Preparing proof',
        detail: 'Preparing the proof and submitting it to the relayer.'
      }
    case 'confirming':
      return transactionLifecyclePresentation({ status: 'confirming' })
    case 'updating-balance':
      return {
        ...transactionLifecyclePresentation({ status: 'confirming' }),
        title: 'Updating balance',
        detail: 'Checking the payout and updating your balance.'
      }
    case 'confirmed':
      return transactionLifecyclePresentation({ status: 'confirmed' }, network)
    case 'failed':
      return {
        detail: status.error,
        icon: 'alert',
        title: 'Needs attention',
        showSteps: false,
        showDetail: true,
        tone: 'warning'
      }
  }
}

export default function PrivacyPaymentReview({
  chainId,
  quote,
  recipientIdentity,
  status,
  hasExplorer,
  nativeCurrency,
  currencyRate,
  sourceName,
  sourceAddress,
  pricesEnabled
}) {
  const [busy, setBusy] = useState(false)
  const [hashCopied, setHashCopied] = useState(false)
  const hashCopyTimer = useRef(null)
  const [recipientCopied, copyRecipient] = useCopiedMessage(quote.recipient)
  const inFlight = useRef(false)
  const dialog = useRef(null)
  const backButton = useRef(null)
  const unshield = quote.purpose === 'unshield'
  const network = privacyPoolChainNames[chainId] || 'Ethereum'
  const monitoring = Boolean(status)
  const receipt = status?.receipt
  const asset = {
    symbol: quote.asset,
    chainId,
    ...(quote.asset === 'ETH'
      ? { native: true }
      : { address: privacyPoolUsdcAddresses[chainId], artworkKey: 'base-yvusdc-h' })
  }
  const decimals = privacyPoolDecimals(quote.asset)
  const rawAmount = (amount) => parseTokenDecimalAmount(amount, decimals)?.toString()

  useEffect(() => () => clearTimeout(hashCopyTimer.current), [])

  const onHashCopied = () => {
    clearTimeout(hashCopyTimer.current)
    setHashCopied(true)
    hashCopyTimer.current = setTimeout(() => setHashCopied(false), 2000)
  }

  useLayoutEffect(() => {
    if (monitoring && !busy && !dialog.current?.contains(document.activeElement)) backButton.current?.focus()
  }, [monitoring, busy])

  async function decide(decision) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    try {
      await link.invoke('privacyPools:decidePayment', quote.id, decision)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const back = () => decide(monitoring ? 'dismiss' : false)

  return (
    <DialogSurface
      ref={dialog}
      className='notify privacyPaymentReview cardShow'
      modal
      busy={busy}
      labelledBy='wren-notify-title'
      onCancel={back}
    >
      <AccountViewFrame
        requestMode
        back={back}
        backRef={backButton}
        backDisabled={busy}
        title={monitoring ? 'Transaction' : 'Review transaction'}
        titleId='wren-notify-title'
      >
        <div className='signerRequest cardShow'>
          <TransactionReviewBody>
            <ClusterBox className='transactionReviewMain'>
              <Cluster className='transactionReviewOverview'>
                <TransactionSummary origin='Wren' network={network}>
                  <TransactionTransferOverview
                    label={unshield ? 'Unshield' : 'Private send'}
                    asset={asset}
                    symbol={quote.asset}
                    amount={rawAmount(quote.receiveAmount)}
                    decimals={decimals}
                    currencyRate={currencyRate}
                    displayFullPrecision
                    caption={quote.legacyNativeEth ? 'Recipient receives' : 'Minimum received'}
                  />
                </TransactionSummary>
              </Cluster>
            </ClusterBox>
            <ClusterBox className='transactionReviewRecipient'>
              <Cluster>
                <TransactionRecipientRow
                  address={quote.recipient}
                  copyLabel='Copy recipient'
                  copied={recipientCopied}
                  identity={recipientIdentity}
                  onCopy={copyRecipient}
                />
              </Cluster>
            </ClusterBox>
            {!monitoring ? (
              <>
                {[
                  [quote.legacyNativeEth ? 'Relayer fee' : 'Est. relayer fee', quote.fee],
                  [quote.legacyNativeEth ? 'Shielded debit' : 'Est. debit', quote.total]
                ].map(([label, amount]) => (
                  <div className='transactionReviewPayoutRow' key={label}>
                    <span className='transactionReviewMetaLabel'>{label}</span>
                    <DisplayValue
                      value={rawAmount(amount)}
                      valueDataParams={{ decimals, displayFullPrecision: true }}
                      currencySymbol={quote.asset}
                      currencySymbolPosition='last'
                    />
                  </div>
                ))}
                <p className='signingReviewTechnical'>
                  The recipient and payout are public.
                  {quote.publicLinkRisk ? ' Timing or amount may link this payout to a deposit.' : ''}
                </p>
              </>
            ) : null}
            {(!monitoring || quote.legacyNativeEth) && (
              <ReviewDetails>
                {quote.legacyNativeEth ? (
                  <p className='signingReviewTechnical'>Legacy native ETH deposit</p>
                ) : null}
                {!monitoring ? (
                  <p className='signingReviewTechnical'>
                    Quote expires at {new Date(quote.expiresAt).toLocaleTimeString()}.
                  </p>
                ) : null}
              </ReviewDetails>
            )}
          </TransactionReviewBody>
        </div>
      </AccountViewFrame>
      {status ? (
        <TransactionFooter
          presentation={paymentProgress(status, network)}
          className={status.phase === 'failed' ? ' requestNoticeTransactionUnconfirmed' : ''}
        >
          {status.hash ? (
            <TransactionEvidence
              hash={status.hash}
              chain={{ type: 'ethereum', id: chainId }}
              explorer={hasExplorer}
              copied={hashCopied}
              onCopy={onHashCopied}
              facts={transactionReceiptFacts({
                chainId,
                receipt,
                confirmations: receipt?.confirmations,
                confirmationsAtReceipt: true,
                nativeCurrency,
                pricesEnabled,
                feeLabel: 'Relayer gas'
              })}
            />
          ) : null}
        </TransactionFooter>
      ) : (
        <div className='signingDecisionShelf'>
          <div className='signingDecisionSummary' role='group' aria-label='Source account and network fee'>
            <ReviewDecisionAccount
              address={sourceAddress}
              name={sourceName}
              label='From shielded balance'
              addressName='shielded balance account address'
            />
            <div className='signingDecisionFee'>
              <span className='signingReviewLabel'>Network fee</span>
              <strong className='signingDecisionFeeValue'>Paid by relayer</strong>
            </div>
          </div>
          <TransactionFooter>
            <TransactionApproval
              approveLabel={unshield ? 'Unshield' : 'Send privately'}
              focusDecline
              approveDisabled={busy}
              declineDisabled={busy}
              onDecline={back}
              onApprove={(event) => {
                if (event.nativeEvent.isTrusted) decide(true)
              }}
            />
          </TransactionFooter>
        </div>
      )}
    </DialogSurface>
  )
}
