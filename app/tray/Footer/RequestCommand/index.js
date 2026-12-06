import FundingAmounts from '../../../../resources/Components/FundingAmounts'
import React from 'react'
import Restore from 'react-restore'

import { isUnconfirmedSubmission, transactionLifecyclePresentation } from './TxBar'
import {
  transactionReceiptFacts,
  TransactionApproval,
  TransactionEvidence,
  TransactionFooter
} from './TransactionFooter'

import Icon from '../../../../resources/Components/Icon'
import QrCode from '../../../../resources/Components/QrCode'
import link from '../../../../resources/link'

import { estimateMaxFeeUSD, gasFeeWarningDetails } from '../../../../resources/domain/transaction/feeWarning'
import {
  isCancelableRequest,
  isSignatureRequest,
  isTransactionFeeDraftSafe,
  subscribeToTransactionFeeDraftSafety
} from '../../../../resources/domain/request'
import { WATCH_ONLY_SIGNING_ERROR } from '../../../../resources/domain/signer'
import { WREN_DEPLOY_ORIGIN, originIdForName } from '../../../../resources/domain/origin'
import { requestReference } from '../../../../resources/store/notifications'
import { externalServiceEnabled } from '../../../../resources/domain/externalServices'

export function accountCodeEvidenceReady(simulation) {
  const evidence = simulation?.accountCodeEvidence
  if (!evidence) return false
  return [evidence.sender, ...(evidence.targets || [])].every(
    (account) =>
      account?.status !== 'unavailable' &&
      !(account?.status === 'delegated' && account.delegateCodeStatus === 'unavailable')
  )
}

export function canApproveTransaction(allowInput, simulation, feeDraftSafe = true) {
  return (
    allowInput &&
    simulation?.status !== 'pending' &&
    simulation?.advancedChecks?.status !== 'pending' &&
    accountCodeEvidenceReady(simulation) &&
    feeDraftSafe
  )
}

export function getRequiredRequestApproval(req) {
  return !req?.status && (req?.approvals || []).find((approval) => !approval.approved)
}

export function isNoSignerError(error) {
  return error === 'No signer' || error === WATCH_ONLY_SIGNING_ERROR
}

export function canContinueContractVerification(req) {
  return Boolean(
    req?.status === 'confirmed' &&
    req.origin === originIdForName(WREN_DEPLOY_ORIGIN) &&
    req.deployment &&
    req.activityId &&
    req.tx?.receipt?.contractAddress
  )
}

export class RequestCommand extends React.Component {
  constructor(props, context) {
    super(props, context)
    this.state = {
      allowInput: false,
      dataView: false,
      feeDraftSafe: isTransactionFeeDraftSafe(props.req?.handlerId),
      signerLocked: false,
      requestActionPending: false,
      requestActionError: '',
      recheckCompleted: false,
      fundingQrOpen: false
    }

    this.scheduleTimer(
      'allowInputTimer',
      () => {
        this.setState({ allowInput: true })
      },
      props.signingDelay || 0
    )
  }

  scheduleTimer(name, callback, delay) {
    clearTimeout(this[name])
    this[name] = setTimeout(() => {
      this[name] = undefined
      callback()
    }, delay)
  }

  componentDidMount() {
    this.mounted = true
    this.unsubscribeFeeDraftSafety = subscribeToTransactionFeeDraftSafety((handlerId) => {
      if (handlerId !== this.props.req?.handlerId) return
      this.setState({ feeDraftSafe: isTransactionFeeDraftSafe(handlerId) })
    })
    this.syncSigningClock()
  }

  componentDidUpdate(previousProps) {
    if (
      previousProps.req?.handlerId !== this.props.req?.handlerId ||
      previousProps.req?.account !== this.props.req?.account ||
      previousProps.req?.status !== this.props.req?.status
    ) {
      this.cancelCompatibilityCheck()
      this.cancelRequestAction?.()
      this.cancelRequestAction = undefined
      this.requestAction = undefined
      this.setState({ recheckCompleted: false, requestActionPending: false, requestActionError: '' })
    }
    this.syncSigningClock()
  }

  componentWillUnmount() {
    this.mounted = false
    this.cancelCompatibilityCheck()
    this.cancelRequestAction?.()
    this.requestAction = undefined
    ;['allowInputTimer', 'txHashCopiedTimer', 'signerLockedTimer', 'signingClockTimer'].forEach((name) => {
      clearTimeout(this[name])
      this[name] = undefined
    })
    if (this.unsubscribeFeeDraftSafety) this.unsubscribeFeeDraftSafety()
  }

  syncSigningClock() {
    const progress = this.props.req?.signingProgress
    const needsClock = this.props.req?.status === 'pending' && progress?.phase === 'waiting-for-signer'
    if (!needsClock) {
      clearTimeout(this.signingClockTimer)
      this.signingClockTimer = undefined
      return
    }
    if (this.signingClockTimer) return
    this.scheduleTimer(
      'signingClockTimer',
      () => {
        if (this.mounted) this.setState({ signingClock: Date.now() })
      },
      1000
    )
  }

  approve(_reqId, req) {
    this.runRequestAction('approveRequest', req)
  }

  decline(req) {
    this.cancelCompatibilityCheck()
    this.setState({ requestActionPending: false })
    link.rpc('declineRequest', requestReference(req), () => {}) // Move to link.send
  }

  runRequestAction(method, req) {
    if (this.state.requestActionPending || this.requestAction) return

    const action = {}
    this.requestAction = action
    this.setState({ requestActionPending: true, requestActionError: '' })
    const onResult = (error) => {
      if (
        !this.mounted ||
        this.requestAction !== action ||
        this.props.req?.handlerId !== req.handlerId ||
        this.props.req?.account !== req.account
      )
        return
      this.requestAction = undefined
      if (error) {
        if (method === 'retryTransactionRequest') {
          this.setState({
            requestActionPending: false,
            requestActionError: '',
            recheckCompleted: true
          })
          return
        }
        this.setState({
          requestActionPending: false,
          requestActionError: 'Wren could not update this request. It is still pending.'
        })
      } else {
        this.setState({ requestActionPending: false, requestActionError: '', recheckCompleted: false })
      }
    }
    const reference = requestReference(req)
    if (method === 'approveRequest')
      this.cancelRequestAction = link.rpc('approveRequest', reference, onResult)
    else if (method === 'retryTransactionRequest')
      this.cancelRequestAction = link.rpc('retryTransactionRequest', reference, onResult)
    else if (method === 'closeFailedTransactionRequest') {
      this.cancelRequestAction = link.rpc('closeFailedTransactionRequest', reference, onResult)
    } else {
      onResult(new Error('Unsupported request action'))
    }
  }

  runReplacementAction(kind, req) {
    if (this.state.requestActionPending) return
    this.setState({ requestActionPending: true, requestActionError: '' })
    link.rpc('replaceTransactionRequest', requestReference(req), kind, (error) => {
      if (!this.mounted) return
      if (error) {
        this.setState({
          requestActionPending: false,
          requestActionError:
            'The original transaction could not be replaced. Its current status was preserved.'
        })
      } else {
        this.setState({ requestActionPending: false, requestActionError: '' })
        link.send('nav:back', 'panel')
      }
    })
  }

  async continueContractVerification(req) {
    if (this.state.requestActionPending) return
    this.setState({ requestActionPending: true, requestActionError: '' })
    try {
      const result = await link.invoke('tray:continueContractVerification', {
        account: req.account,
        handlerId: req.handlerId
      })
      if (!this.mounted) return
      if (!result?.success) {
        this.setState({
          requestActionPending: false,
          requestActionError: 'Verification could not be opened. The deployment is still confirmed.'
        })
        return
      }
      this.setState({ requestActionPending: false, requestActionError: '' })
      link.send('tray:action', 'navDash', {
        view: 'contracts',
        data: {
          mode: 'verify',
          operationId: result.operationId,
          chainId: result.chainId,
          address: result.address
        }
      })
    } catch {
      if (!this.mounted) return
      this.setState({
        requestActionPending: false,
        requestActionError: 'Verification could not be opened. The deployment is still confirmed.'
      })
    }
  }

  cancelCompatibilityCheck() {
    clearTimeout(this.compatibilityTimer)
    this.cancelCompatibilityRpc?.()
    this.cancelCompatibilityRpc = undefined
    this.compatibilityAttempt = undefined
  }

  checkSignerCompatibility(req, onCompatible) {
    if (this.state.requestActionPending || this.compatibilityAttempt) return
    const attempt = {}
    this.compatibilityAttempt = attempt
    this.setState({ requestActionPending: true, requestActionError: '' })
    const finish = (error, compatibility) => {
      if (this.compatibilityAttempt !== attempt) return
      this.cancelCompatibilityCheck()
      if (
        !this.mounted ||
        this.props.req?.handlerId !== req.handlerId ||
        this.props.req?.account !== req.account ||
        this.props.req?.status !== undefined
      )
        return
      this.setState({ requestActionPending: false }, () => {
        if (
          !this.mounted ||
          this.props.req?.handlerId !== req.handlerId ||
          this.props.req?.status !== undefined
        )
          return
        if (error === 'timeout') {
          this.setState({ requestActionError: 'Signer check unavailable. Try again.' })
        } else if (!this.handleSignerCompatibilityFailure(error, compatibility, req)) {
          onCompatible(compatibility)
        }
      })
    }
    this.compatibilityTimer = setTimeout(() => finish('timeout'), 10_000)
    this.cancelCompatibilityRpc = link.rpc('signerCompatibility', req.account, req.handlerId, finish)
  }

  handleSignerCompatibilityFailure(error, compatibility, req) {
    if (!error && compatibility) return false

    if (isNoSignerError(error)) {
      this.store.notify('noSignerWarning', { req })
    } else if (error === 'Signer unavailable') {
      this.setState({ signerLocked: true })
      this.scheduleTimer(
        'signerLockedTimer',
        () => {
          this.setState({ signerLocked: false })
        },
        3000
      )
    } else {
      this.store.notify('signerUnavailableWarning', { req })
    }

    return true
  }

  declinedStatus(isTransaction, notice) {
    if (notice === 'Network changed before signing') {
      return (
        <div className='requestNotice requestNoticeDeclined'>
          <div className='requestNoticeInner requestNoticeDeclinedInner' role='status'>
            <strong>{isTransaction ? 'Transaction canceled' : 'Request canceled'}</strong>
            <span>The network changed before signing. Nothing was signed or sent.</span>
          </div>
        </div>
      )
    }

    const title = isTransaction ? 'Transaction declined' : 'Request declined'
    const message = 'Nothing was signed or sent.'

    return (
      <div className='requestNotice requestNoticeDeclined'>
        <div className='requestNoticeInner requestNoticeDeclinedInner' role='status'>
          <strong>{title}</strong>
          <span>{message}</span>
        </div>
      </div>
    )
  }

  sentStatus() {
    const { req } = this.props
    const { status } = req
    const chain = {
      type: 'ethereum',
      id: parseInt(req.data.chainId, 'hex')
    }

    const { isTestnet, explorer } = this.store('main.networks', chain.type, chain.id) || {}
    const nativeCurrency = this.store('main.networksMeta', chain.type, chain.id, 'nativeCurrency')
    const hash = req.tx?.hash
    const receipt = req.tx?.receipt
    const unconfirmedSubmission = isUnconfirmedSubmission(req)
    const replaceable = Boolean(
      hash && !receipt && !unconfirmedSubmission && ['verifying', 'sent'].includes(status)
    )
    const canVerifySource = canContinueContractVerification(req)

    const facts = transactionReceiptFacts({
      chainId: chain.id,
      receipt,
      confirmations: !unconfirmedSubmission && (hash || receipt) ? req.tx?.confirmations : undefined,
      transactionData: req.data,
      nativeCurrency,
      isTestnet,
      pricesEnabled: externalServiceEnabled(this.store('main.externalServices'), 'prices')
    })
    if (unconfirmedSubmission && (hash || receipt)) facts.unshift(['RPC acceptance', 'Unconfirmed'])

    return (
      <TransactionEvidence
        hash={hash}
        expected={unconfirmedSubmission}
        chain={chain}
        explorer={explorer}
        copied={this.state.txHashCopied}
        onCopy={() => {
          this.setState({ txHashCopied: true })
          this.scheduleTimer('txHashCopiedTimer', () => this.setState({ txHashCopied: false }), 3000)
        }}
        facts={facts}
        actions={
          <>
            {replaceable && (
              <button
                type='button'
                className='wrenControl wrenControlSecondary txLifecycleAction txLifecycleActionGood'
                disabled={this.state.requestActionPending}
                onClick={() => {
                  this.runReplacementAction('speed', req)
                }}
              >
                Speed up
              </button>
            )}
            {canVerifySource && (
              <button
                type='button'
                className='wrenControl wrenControlSecondary txLifecycleAction txLifecycleActionVerify'
                disabled={this.state.requestActionPending}
                onClick={() => this.continueContractVerification(req)}
              >
                {this.state.requestActionPending ? 'Opening…' : 'Verify source'}
              </button>
            )}
            {replaceable && (
              <button
                type='button'
                className='wrenControl wrenControlSecondary txLifecycleAction txLifecycleActionBad'
                disabled={this.state.requestActionPending}
                onClick={() => {
                  this.runReplacementAction('cancel', req)
                }}
              >
                Cancel
              </button>
            )}
          </>
        }
      >
        {this.state.requestActionError ? (
          <div className='requestActionError' role='alert'>
            {this.state.requestActionError}
          </div>
        ) : null}
        {isCancelableRequest(status) && (
          <button
            type='button'
            className='wrenControl wrenControlSecondary txLifecycleCancelRequest'
            onClick={() => this.decline(req)}
          >
            Cancel
          </button>
        )}
      </TransactionEvidence>
    )
  }

  signOrDecline() {
    const { req } = this.props
    const earnPaused =
      req.yearnRequiresVaultData && !externalServiceEnabled(this.store('main.externalServices'), 'earn')
    const allowApproval =
      !earnPaused &&
      !getRequiredRequestApproval(req) &&
      !this.state.requestActionPending &&
      canApproveTransaction(this.state.allowInput, req.simulation, this.state.feeDraftSafe)
    const chain = {
      type: 'ethereum',
      id: parseInt(req.data.chainId, 'hex')
    }
    const feeEstimate = estimateMaxFeeUSD(this.store, chain, req.data)

    const advancedPending = req.simulation?.advancedChecks?.status === 'pending'
    const reviewPending = req.simulation?.status === 'pending'
    const simulationFailed = ['failed', 'reverted'].includes(req.simulation?.status)
    return (
      <TransactionApproval
        declineWarning={!simulationFailed}
        declineDisabled={!this.state.allowInput}
        approveDisabled={!allowApproval}
        signerLocked={this.state.signerLocked}
        onDecline={() => {
          if (this.state.allowInput) this.decline(req)
        }}
        onApprove={() => {
          if (allowApproval) {
            this.checkSignerCompatibility(req, (compatibility) => {
              if (!compatibility.compatible && !this.store('main.mute.signerCompatibilityWarning')) {
                this.store.notify('signerCompatibilityWarning', { req, compatibility, chain: chain })
                return
              }

              const feeWarning = gasFeeWarningDetails(this.store, feeEstimate)
              if (feeWarning) {
                this.store.notify('gasFeeWarning', { req, ...feeWarning })
              } else {
                this.approve(req.handlerId, req)
              }
            })
          }
        }}
        approveLabel={
          this.state.signerLocked ? (
            <span style={{ display: 'flex' }}>
              <span>
                <Icon name='sign' size={19} />
              </span>
              <span>
                <Icon name='lock' size={13} />
              </span>
            </span>
          ) : (
            <span>
              {this.state.requestActionPending
                ? 'Preparing'
                : reviewPending
                  ? 'Checking'
                  : advancedPending
                    ? 'Finishing checks'
                    : 'Sign transaction'}
            </span>
          )
        }
      >
        <div className='requestActionContext'>
          <span className='requestActionContextCopy'>
            <strong>
              {earnPaused
                ? 'Earn vault data is off'
                : this.state.requestActionPending
                  ? 'Preparing to sign'
                  : reviewPending
                    ? 'Checking transaction'
                    : advancedPending
                      ? 'Final checks'
                      : ''}
            </strong>

            {this.state.requestActionError ? (
              <span className='requestActionError' role='alert'>
                {this.state.requestActionError}
              </span>
            ) : null}
          </span>
        </div>
      </TransactionApproval>
    )
  }

  renderTxCommand() {
    const { req } = this.props
    const { notice } = req

    if (req.status === 'declined') return this.declinedStatus(true, req.notice)
    if (req.status === 'error' && req.retainedPreBroadcastError) {
      return this.retainedPreBroadcastFailureStatus(req)
    }

    if (req.type === 'transaction' && req.status === 'pending') {
      return this.signingStatus(req)
    }

    if (!notice && req.status === undefined) {
      return <TransactionFooter>{this.signOrDecline()}</TransactionFooter>
    }

    const className = canContinueContractVerification(req)
      ? ' requestNoticeTransactionDeploymentStatus'
      : isUnconfirmedSubmission(req)
        ? ' requestNoticeTransactionUnconfirmed'
        : ''
    const networkName =
      this.store('main.networks', 'ethereum', parseInt(req.data.chainId, 'hex'), 'name') || 'the network'
    return (
      <TransactionFooter
        presentation={transactionLifecyclePresentation(req, networkName)}
        className={className}
      >
        {this.sentStatus()}
      </TransactionFooter>
    )
  }

  signingStatus(req) {
    const isTransaction = req.type === 'transaction'
    const subject = isTransaction
      ? 'transaction'
      : req.type === 'signErc20Permit'
        ? 'approval'
        : req.type === 'signTypedData'
          ? 'signature request'
          : 'message'
    const progress = req.signingProgress || {
      phase: isTransaction ? 'rechecking-safety' : 'waiting-for-signer',
      startedAt: Date.now()
    }
    const elapsed = Math.max(0, Date.now() - progress.startedAt)
    const signerName = progress.signerName || (progress.signerType === 'trezor' ? 'Trezor' : 'signer')
    const trezor = progress.signerType === 'trezor'
    const phaseCopy = {
      'preparing-nonce': {
        title: 'Preparing transaction',
        detail: 'Wren is preparing the transaction nonce.',
        button: 'Preparing'
      },
      'rechecking-safety': {
        title: 'Rechecking transaction',
        detail: 'Checking the latest balance and account code.',
        button: 'Rechecking'
      },
      'sending-to-signer': {
        title: 'Sending to signer',
        detail: `Wren is sending the ${subject} to your ${signerName}.`,
        button: 'Sending'
      },
      signed: {
        title: isTransaction ? 'Transaction signed' : 'Signed',
        detail: isTransaction
          ? 'Wren is preparing to send the signed transaction.'
          : 'Wren is returning the signature.',
        button: 'Signed'
      }
    }
    let presentation = phaseCopy[progress.phase]
    if (progress.phase === 'waiting-for-signer') {
      if (trezor && elapsed >= 10_000) {
        presentation = {
          title: 'Still waiting for Trezor',
          detail: `Check that your Trezor is connected and showing this ${subject}.`,
          button: 'Waiting'
        }
      } else if (trezor && elapsed >= 5_000) {
        presentation = {
          title: 'Still waiting for Trezor',
          detail: `Check your Trezor and approve the ${subject}.`,
          button: 'Waiting'
        }
      } else if (trezor) {
        presentation = {
          title: 'Waiting for Trezor',
          detail: 'Continue in Trezor Suite, then approve on your device.',
          button: 'Waiting'
        }
      } else {
        presentation = {
          title: 'Waiting for signer',
          detail: `Review and approve the ${subject} on your signer.`,
          button: 'Waiting'
        }
      }
    }
    presentation ||= isTransaction
      ? {
          title: 'Preparing transaction',
          detail: 'Wren is preparing the transaction for signing.',
          button: 'Preparing'
        }
      : {
          title: 'Waiting for signer',
          detail: `Review and approve the ${subject} on your signer.`,
          button: 'Waiting'
        }

    return (
      <div
        className={`requestApprove ${isTransaction ? 'requestApproveTransaction' : 'requestApproveSignature'} requestApproveSigning`}
        aria-busy='true'
      >
        <div className='requestActionContext' role='status' aria-live='polite'>
          <span className='requestActionContextIcon requestActionContextIconSign'>
            <Icon name='sign' size={19} />
          </span>
          <span className='requestActionContextCopy'>
            <strong>{presentation.title}</strong>
            <span>{presentation.detail}</span>
          </span>
        </div>
        <div className='requestActionButtons'>
          <button type='button' className='requestDecline' onClick={() => this.decline(req)}>
            <span className='requestDeclineButton _txButton _txButtonBad'>
              <span>Cancel</span>
            </span>
          </button>
          <button type='button' className='requestSign' disabled>
            <span className='requestSignButton _txButton'>
              <span>{presentation.button}</span>
            </span>
          </button>
        </div>
      </div>
    )
  }

  retainedPreBroadcastFailureStatus(req) {
    const recoverable = Boolean(req.recoverableError)
    const changed = req.recoverableError?.code === 'account-code-evidence-changed'
    const funding = req.recoverableError?.code === 'transaction-funding-insufficient'
    const fundingUnavailable = req.recoverableError?.code === 'transaction-funding-unavailable'
    const fundingEvidence = funding ? req.recoverableError?.data : undefined
    const chainId = Number.parseInt(req.data?.chainId, 16)
    const nativeCurrency =
      (funding ? this.store('main.networksMeta', 'ethereum', chainId)?.nativeCurrency : undefined) || {}
    const decimals = Number.isInteger(nativeCurrency.decimals) ? nativeCurrency.decimals : 18
    const symbol = nativeCurrency.symbol || 'native currency'
    const pending = this.state.requestActionPending
    const recheckCompleted = this.state.recheckCompleted
    const title = recoverable
      ? funding
        ? 'More funds needed'
        : fundingUnavailable
          ? recheckCompleted
            ? 'Still unavailable'
            : 'Funding check unavailable'
          : changed
            ? 'Transaction state changed'
            : 'Safety check unavailable'
      : 'Signing did not complete'
    const failureNotice = (req.notice || 'Signing did not complete').replace(/[.]+$/u, '')
    const detail = recoverable
      ? funding
        ? 'The account cannot cover the value and maximum network fee. Nothing was signed or sent.'
        : fundingUnavailable
          ? 'Balance or fee data unavailable. Nothing signed.'
          : changed
            ? 'Account code changed during the final safety check. Nothing was signed or sent.'
            : 'Nothing signed or sent.'
      : `${failureNotice}. No transaction was sent.`

    return (
      <div
        className={`requestApprove requestApproveTransaction requestApproveRecoverable${!funding ? ' requestApproveRecoveryStatus' : ''}`}
      >
        <div className='requestActionContext' role='alert'>
          <span className='requestActionContextIcon requestActionContextIconAlert'>
            <Icon name='alert' size={19} />
          </span>
          <div className='requestActionContextCopy'>
            <strong>{title}</strong>
            <span>{detail}</span>
            {fundingEvidence ? (
              <FundingAmounts
                evidence={fundingEvidence}
                decimals={decimals}
                symbol={symbol}
                hideBalances={this.store('selected.hideBalances')}
              />
            ) : null}
            {funding ? (
              <span className='transactionFundingActions'>
                <button type='button' onClick={() => link.send('tray:clipboardData', req.account)}>
                  Copy address
                </button>
                <button
                  type='button'
                  aria-expanded={this.state.fundingQrOpen}
                  onClick={() => this.setState(({ fundingQrOpen }) => ({ fundingQrOpen: !fundingQrOpen }))}
                >
                  {this.state.fundingQrOpen ? 'Hide receive QR' : 'Show receive QR'}
                </button>
              </span>
            ) : null}
            {funding && this.state.fundingQrOpen ? (
              <QrCode
                className='transactionFundingQr'
                label='QR code for funding account address'
                value={req.account}
              />
            ) : null}
            <span
              aria-atomic='true'
              aria-hidden={this.state.requestActionError ? undefined : 'true'}
              aria-live='polite'
              className='requestActionError'
            >
              {this.state.requestActionError || '\u00a0'}
            </span>
          </div>
        </div>
        <div className='requestActionButtons'>
          <button
            type='button'
            className='requestDecline'
            disabled={pending}
            onClick={() => this.runRequestAction('closeFailedTransactionRequest', req)}
          >
            <span className='requestDeclineButton _txButton'>
              <span>Close request</span>
            </span>
          </button>
          {recoverable ? (
            <button
              type='button'
              className='requestSign'
              disabled={pending}
              onClick={() => this.runRequestAction('retryTransactionRequest', req)}
            >
              <span className='requestSignButton _txButton'>
                <span>{pending ? 'Checking…' : 'Recheck'}</span>
              </span>
            </button>
          ) : null}
        </div>
      </div>
    )
  }

  renderSignDataCommand() {
    const { req } = this.props
    const { status, notice } = req

    if (status === 'declined') return this.declinedStatus(false, req.notice)
    if (status === 'pending') return this.signingStatus(req)

    const requiredApproval = getRequiredRequestApproval(req)
    const signLabel = req.context?.privacyPoolsKey
      ? 'Unlock balance'
      : req.type === 'signErc20Permit'
        ? 'Sign approval'
        : 'Sign message'

    return (
      <div>
        {notice ? (
          <div key={notice + status} className='requestNotice'>
            {(() => {
              if (status === 'success') {
                return (
                  <div key={status} className='requestNoticeInner requestNoticeSuccess'>
                    <div className='requestNoticeInnerSymbol'>
                      <Icon name='check' size={40} />
                    </div>
                    <div className='requestNoticeInnerText'>{notice}</div>
                  </div>
                )
              } else if (status === 'error') {
                return (
                  <div key={status} className='requestNoticeInner requestNoticeError'>
                    <div className='requestNoticeInnerSymbol'>
                      <Icon name='blocked' size={40} />
                    </div>
                    <div className='requestNoticeInnerText'>{notice}</div>
                  </div>
                )
              } else {
                return (
                  <div key={notice} className='requestNoticeInner'>
                    <div className='requestNoticeInnerText'>{notice}</div>
                  </div>
                )
              }
            })()}
          </div>
        ) : (
          <div className='requestApprove requestApproveSignature'>
            <div className='requestActionContext'>
              <span className='requestActionContextCopy'>
                <strong>{this.state.requestActionPending ? 'Preparing to sign' : ''}</strong>
                {this.state.requestActionError ? (
                  <span className='requestActionError' role='alert'>
                    {this.state.requestActionError}
                  </span>
                ) : null}
              </span>
            </div>
            <div className='requestActionButtons'>
              <button
                type='button'
                className='requestDecline'
                disabled={!this.state.allowInput}
                onClick={() => {
                  if (this.state.allowInput) this.decline(req)
                }}
              >
                <span className='requestDeclineButton _txButton _txButtonBad'>
                  <span>Decline</span>
                </span>
              </button>
              <button
                type='button'
                className='requestSign'
                disabled={
                  !this.state.allowInput || this.state.requestActionPending || Boolean(requiredApproval)
                }
                onClick={() => {
                  if (this.state.allowInput && !requiredApproval) {
                    this.checkSignerCompatibility(req, () => this.approve(req.handlerId, req))
                  }
                }}
              >
                <span className='requestSignButton _txButton'>
                  <span>{this.state.requestActionPending ? 'Preparing' : signLabel}</span>
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  render() {
    const { req } = this.props
    if (!req) return null
    const crumb = this.store('windows.panel.nav')[0] || {}

    if (req.type === 'transaction' && ['confirm', 'adjustFee'].includes(crumb.data?.step)) {
      return this.renderTxCommand()
    } else if (isSignatureRequest(req)) {
      return this.renderSignDataCommand()
    } else {
      return null
    }
  }
}

export default Restore.connect(RequestCommand)
