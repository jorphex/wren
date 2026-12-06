import Icon from '../../../../../../resources/Components/Icon'
import React from 'react'
import Restore from 'react-restore'

import link from '../../../../../../resources/link'

import {
  ClusterBox,
  Cluster,
  ClusterRow,
  ClusterStatus,
  ClusterValue
} from '../../../../../../resources/Components/Cluster'
import AddressIdentity from '../../../../../../resources/Components/AddressIdentity'
import { ReviewApprovalArguments } from '../../../../../../resources/Components/SigningReview'
import { tokenApprovalReview } from '../../../../../../resources/domain/transaction/allowance'
import AddressSafetyStatus, {
  addressSafetyTarget
} from '../../../../../../resources/Components/AddressSafetyStatus'
import {
  lookupAddressBookEntry,
  resolveLocalAddressIdentity
} from '../../../../../../resources/domain/addressBook/identity'
import { getAddress } from '../../../../../../resources/utils'

const YEARN_ACTION_LABELS = {
  approve: 'Yearn token approval',
  deposit: 'Yearn vault deposit',
  withdraw: 'Yearn vault withdrawal',
  stake: 'Yearn vault stake',
  'start-cooldown': 'Start Yearn cooldown',
  'cancel-cooldown': 'Cancel Yearn cooldown'
}

export const TransactionRecipientRow = ({
  address,
  assessment,
  copyLabel = 'Copy transaction recipient address',
  copied,
  identity,
  label = 'To',
  onCopy
}) => (
  <ClusterRow>
    <ClusterValue ariaLabel={copyLabel} pointerEvents onClick={onCopy}>
      <span className='transactionReviewMetaLabel transactionReviewRecipientLabel'>{label}</span>
      <div className='clusterAddress'>
        <AddressIdentity
          address={address}
          complete
          matchingPositions={addressSafetyTarget(assessment, address)?.matchingPositions}
          label={identity?.label}
          revealOnHover={false}
          source={identity?.source}
        />
        <span className={`signingReviewCopyIcon${copied ? ' signingReviewCopyIconCopied' : ''}`}>
          <Icon name={copied ? 'check' : 'copy'} size={16} />
        </span>
        <AddressSafetyStatus address={address} assessment={assessment} />
      </div>
      <span
        aria-hidden='true'
        className={`transactionReviewCopyFeedback${copied ? ' transactionReviewCopyFeedbackVisible' : ''}`}
      >
        Address copied
      </span>
    </ClusterValue>
    <ClusterStatus>{copied ? 'Transaction recipient address copied' : ''}</ClusterStatus>
  </ClusterRow>
)

class TxRecipient extends React.Component {
  constructor(...args) {
    super(...args)
    this.state = {
      copied: false
    }
  }

  copyAddress(data) {
    link.send('tray:clipboardData', data)
    this.setState({ copied: true })
    clearTimeout(this.copyTimer)
    this.copyTimer = setTimeout(() => this.setState({ copied: false }), 1000)
  }

  componentWillUnmount() {
    clearTimeout(this.copyTimer)
  }

  render() {
    const req = this.props.req
    const address = req.data.to ? getAddress(req.data.to) : ''
    if (!address) return null

    const ensName = req.recipient && req.recipient.length < 25 ? req.recipient : ''
    const localIdentity = address
      ? resolveLocalAddressIdentity(this.store('main.addressBook'), this.store('main.accounts'), address)
      : undefined
    const yearnAction = (req.recognizedActions || []).find(({ id }) => id?.startsWith('yearn:'))
    const approval = tokenApprovalReview(req.data, req.simulation)
    const yearnData = yearnAction?.data || {}
    const savedContact = lookupAddressBookEntry(this.store('main.addressBook'), address)
    const canOpenContact = !this.props.readOnly && !req.status && req.recipientType === 'contract'
    const hasApprovalAction = req.recognizedActions?.some(({ id }) => id === 'erc20:approve')
    const tokenCall =
      approval?.kind === 'erc721' ||
      approval?.kind === 'erc20' ||
      req.recognizedActions?.some(({ id }) => id === 'erc20:transfer')
    const title = yearnAction
      ? 'Calling Yearn Contract'
      : req.recipientType === 'contract'
        ? 'Calling Contract'
        : 'Recipient Account'
    return (
      <ClusterBox className='transactionReviewRecipient' title={title} animationSlot={this.props.i}>
        <Cluster>
          <TransactionRecipientRow
            address={address}
            assessment={req.addressSafety}
            copied={this.state.copied}
            identity={localIdentity || (ensName ? { label: ensName, source: 'ENS' } : undefined)}
            label={tokenCall ? 'Token contract' : req.recipientType === 'contract' ? 'Contract' : 'To'}
            onCopy={() => this.copyAddress(address)}
          />

          {approval &&
          (!hasApprovalAction || approval.kind !== 'erc20') &&
          !yearnAction &&
          !req.approvalRevocation ? (
            <ReviewApprovalArguments approval={approval} assessment={req.addressSafety} />
          ) : null}

          {canOpenContact ? (
            <ClusterRow className='transactionReviewRecipientContact'>
              <button
                type='button'
                className='wrenControl wrenControlSecondary wrenControlCompact'
                onClick={() =>
                  link.send('tray:action', 'navDash', {
                    view: 'addressBook',
                    data: { screen: 'edit', ...(savedContact ? { address } : { seed: address }) }
                  })
                }
              >
                {savedContact ? 'View contact' : 'Save to Contacts'}
              </button>
            </ClusterRow>
          ) : null}

          {this.props.technical && req.decodedData && req.decodedData.method ? (
            <ClusterRow>
              <ClusterValue>
                <span className={'clusterTag'} style={{ color: 'var(--good)', fontSize: '16px' }}>
                  {(() => {
                    if (req.decodedData.method.length > 17) return `${req.decodedData.method.substr(0, 15)}..`
                    return req.decodedData.method
                  })()}
                </span>
              </ClusterValue>
            </ClusterRow>
          ) : this.props.technical && yearnAction ? (
            <ClusterRow>
              <ClusterValue>
                <div className='clusterTag' style={{ color: 'var(--good)' }}>
                  {YEARN_ACTION_LABELS[yearnData.action] || 'Allowlisted Yearn action'}
                </div>
              </ClusterValue>
            </ClusterRow>
          ) : this.props.technical && req.recipientType === 'contract' ? (
            <ClusterRow>
              <ClusterValue>
                <div className='clusterTag'>
                  {req.calldataDecodeStatus === 'pending'
                    ? 'Identifying contract method…'
                    : 'Contract method not decoded'}
                </div>
              </ClusterValue>
            </ClusterRow>
          ) : null}
          {this.props.technical && yearnAction ? (
            <ClusterRow>
              <ClusterValue>
                <div className='clusterTag'>Allowlisted vault: {yearnData.vaultName}</div>
              </ClusterValue>
            </ClusterRow>
          ) : null}
          {this.props.technical && req.decodedData && req.decodedData.source && (
            <ClusterRow>
              <ClusterValue>
                <div className='clusterTag'>{'abi source: ' + req.decodedData.source}</div>
              </ClusterValue>
            </ClusterRow>
          )}
        </Cluster>
      </ClusterBox>
    )
  }
}

export default Restore.connect(TxRecipient)
