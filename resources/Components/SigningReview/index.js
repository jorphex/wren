import { useEffect, useRef } from 'react'

import Icon from '../Icon'
import AddressIdentity from '../AddressIdentity'
import AddressSafetyStatus, { addressSafetyTarget } from '../AddressSafetyStatus'
import useCopiedMessage from '../../Hooks/useCopiedMessage'

export const ReviewContext = ({ origin, network }) => (
  <div className='signingReviewContext'>
    <span className='signingReviewOrigin'>
      <Icon name='apps' size={16} />
      {origin || 'Unknown app'}
    </span>
    <span className='signingReviewNetwork'>{network || 'Unknown network'}</span>
  </div>
)

export const ReviewAddress = ({ address, label, name, source, matchingPositions }) => {
  const [copied, copy] = useCopiedMessage(address)
  if (!address) return null
  return (
    <div className='signingReviewAddressRow'>
      {label ? <span className='signingReviewLabel'>{label}</span> : null}
      <button
        type='button'
        className={`signingReviewAddress wrenControlCompact${copied ? ' signingReviewAddressCopied' : ''}`}
        aria-label={`Copy ${name || label?.toLowerCase() || 'address'}`}
        onClick={copy}
      >
        <span className='clusterAddress'>
          <AddressIdentity
            address={address}
            complete
            label={source?.label}
            source={source?.source}
            matchingPositions={matchingPositions}
            revealOnHover={false}
          />
        </span>
        <Icon name={copied ? 'check' : 'copy'} size={16} />
      </button>
      <span className='signingReviewCopyStatus' role='status' aria-live='polite'>
        {copied ? 'Address copied' : ''}
      </span>
    </div>
  )
}

export const ReviewDecisionAccount = ({
  address,
  name,
  label = 'Signing with',
  addressName = 'signing account address'
}) => {
  if (!address) return null
  return (
    <>
      <div className='signingDecisionAccount'>
        <span className='signingReviewLabel'>{label}</span>
        <strong>{name || 'Account'}</strong>
      </div>
      <ReviewAddress address={address} name={addressName} />
    </>
  )
}

export const approvalReviewTitle = (approval, checking) => {
  if (approval?.kind === 'erc20')
    return approval.amount === '0' ? 'Revoke token spending' : 'Allow token spending'
  if (approval?.kind === 'erc721') {
    return approval.spender === '0x0000000000000000000000000000000000000000'
      ? 'Revoke NFT approval'
      : 'Approve NFT'
  }
  if (approval?.kind === 'unknown') return checking ? 'Checking approval' : 'Approval type unknown'
}

export const ReviewApprovalArguments = ({ approval, assessment }) => (
  <>
    <ReviewAddress
      address={approval.spender}
      label={{ unknown: 'Target address', erc20: 'Spender', erc721: 'Approved address' }[approval.kind]}
      matchingPositions={addressSafetyTarget(assessment, approval.spender)?.matchingPositions}
    />
    <AddressSafetyStatus address={approval.spender} assessment={assessment} />
    <div className='signingReviewAddressRow'>
      <span className='signingReviewLabel'>
        {approval.kind === 'erc721'
          ? 'Token ID'
          : approval.kind === 'erc20'
            ? 'Amount in base units'
            : 'Raw value'}
      </span>
      <code>{approval.amount}</code>
    </div>
  </>
)

export const HardwareContractReview = ({ signer, hasCalldata }) =>
  signer?.type?.toLowerCase() === 'ledger' && hasCalldata ? (
    <p className='signingReviewTechnical'>
      Ledger can’t decode this call on-screen. Verify the details in Wren first.
    </p>
  ) : null

export const ReviewDetails = ({ children, label = 'Advanced details', initiallyOpen = false }) => {
  const ref = useRef()
  useEffect(() => {
    if (initiallyOpen && ref.current) {
      ref.current.open = true
      const frame = requestAnimationFrame(() => {
        if (!ref.current) return
        const field = ref.current.querySelector(
          'input:not(:disabled), select:not(:disabled), textarea:not(:disabled)'
        )
        field?.focus({ preventScroll: true })
        ;(field || ref.current).scrollIntoView?.({ block: field ? 'center' : 'nearest' })
      })
      return () => cancelAnimationFrame(frame)
    }
  }, [initiallyOpen])
  return (
    <details className='signingReviewDetails' ref={ref}>
      <summary>
        {label}
        <Icon name='chevron-right' size={16} />
      </summary>
      <div className='signingReviewDetailsBody'>{children}</div>
    </details>
  )
}
