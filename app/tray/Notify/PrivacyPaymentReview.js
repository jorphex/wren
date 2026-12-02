import { useRef, useState } from 'react'
import DialogSurface from '../../../resources/Components/DialogSurface'
import { ReviewAddress, ReviewContext, ReviewDetails } from '../../../resources/Components/SigningReview'
import link from '../../../resources/link'

export default function PrivacyPaymentReview({ chainId, quote, recipientIdentity }) {
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const title = quote.purpose === 'unshield' ? 'Review unshield' : 'Review private send'
  const amount = (value) => value + ' ' + quote.asset

  async function decide(approved) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    try {
      await link.invoke('privacyPools:decidePayment', quote.id, approved)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <DialogSurface
      className='notify privacyPaymentReview cardShow'
      modal
      busy={busy}
      labelledBy='wren-notify-title'
      onCancel={() => decide(false)}
    >
      <div className='approveTransaction signingPermitReview'>
        <ReviewContext origin='Wren' network={chainId === 1 ? 'Ethereum' : 'Base'} />
        <h2 className='signingReviewTitle' id='wren-notify-title'>
          {title}
        </h2>
        {quote.legacyNativeEth ? <p className='signingReviewTechnical'>Native ETH note</p> : null}
        <section className='signingPermissionCard'>
          <div className='signingPermitLimit'>
            <div>
              <span className='signingAuthorityLabel'>
                {quote.legacyNativeEth ? 'Recipient gets' : 'Minimum received'}
              </span>
              <strong>{amount(quote.receiveAmount)}</strong>
            </div>
          </div>
          <ReviewAddress address={quote.recipient} label='Recipient' source={recipientIdentity} />
          <div className='signingPermissionDates'>
            <div>
              <span className='signingAuthorityLabel'>{quote.legacyNativeEth ? 'Fee' : 'Estimated fee'}</span>
              <strong>{amount(quote.fee)}</strong>
            </div>
            <div>
              <span className='signingAuthorityLabel'>
                {quote.legacyNativeEth ? 'Debit' : 'Estimated debit'}
              </span>
              <strong>{amount(quote.total)}</strong>
            </div>
          </div>
        </section>
        <p className='signingReviewTechnical'>The recipient and payout are public.</p>
        {quote.publicLinkRisk ? (
          <p className='signingReviewTechnical'>Timing or amount may link this payout to a deposit.</p>
        ) : null}
        <ReviewDetails label='Quote details'>
          <p>Expires at {new Date(quote.expiresAt).toLocaleTimeString()}.</p>
        </ReviewDetails>
      </div>
      <div className='privacyPaymentActions'>
        <button
          type='button'
          className='wrenControl wrenControlSecondary wrenControlLarge'
          data-dialog-initial-focus
          disabled={busy}
          onClick={() => decide(false)}
        >
          Cancel
        </button>
        <button
          type='button'
          className='wrenControl wrenControlPrimary wrenControlLarge'
          disabled={busy}
          onClick={(event) => {
            if (event.nativeEvent.isTrusted) decide(true)
          }}
        >
          {quote.purpose === 'unshield' ? 'Unshield' : 'Send privately'}
        </button>
      </div>
    </DialogSurface>
  )
}
