import React from 'react'

import Icon from '../../../../../resources/Components/Icon'
import AddressIdentity from '../../../../../resources/Components/AddressIdentity'
import AddressSafetyStatus, {
  addressSafetyTarget
} from '../../../../../resources/Components/AddressSafetyStatus'
import link from '../../../../../resources/link'
import { resolveLocalAddressIdentity } from '../../../../../resources/domain/addressBook/identity'
import {
  HardwareContractReview,
  ReviewApprovalArguments,
  ReviewContext,
  approvalReviewTitle
} from '../../../../../resources/Components/SigningReview'
import { tokenApprovalReview } from '../../../../../resources/domain/transaction/allowance'
import ReviewAcknowledgements from '../ReviewAcknowledgements'
import { SimulationAllowance, SimulationEffects } from '../TransactionRequest/ViewData/effects'
import { formatNativeMaximum, parseWalletCallsDraft, walletCallMaximum } from './adjustment'

const QUANTITY = /^0x(?:0|[1-9a-fA-F][0-9a-fA-F]*)$/

const quantity = (value) => {
  if (typeof value !== 'string' || !QUANTITY.test(value)) return
  try {
    return BigInt(value)
  } catch {
    return
  }
}

const shortAddress = (value = '') =>
  typeof value === 'string' && value.length > 14 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value

const formatNative = (value, decimals, symbol) => {
  const parsed = quantity(value)
  return parsed === undefined ? `? ${symbol}` : formatNativeMaximum(parsed, decimals, symbol)
}

const formatInteger = (value) => quantity(value)?.toLocaleString('en-US') || 'unavailable'

const formatGwei = (value) => {
  const parsed = quantity(value)
  if (parsed === undefined) return 'unavailable'
  const whole = parsed / 1_000_000_000n
  const fraction = (parsed % 1_000_000_000n).toString().padStart(9, '0').replace(/0+$/, '')
  return `${whole}${fraction ? `.${fraction}` : ''} Gwei`
}

const simulationLabel = (simulation) => {
  if (!simulation || simulation.status === 'pending')
    return { label: 'Simulation in progress', tone: 'pending' }
  if (simulation.status === 'succeeded') return { label: 'Simulation found no failures', tone: 'success' }
  if (simulation.status === 'reverted') return { label: 'Simulation found a reverting call', tone: 'danger' }
  if (simulation.status === 'unavailable')
    return { label: 'Stateful simulation unavailable', tone: 'warning' }
  return { label: 'Stateful simulation failed', tone: 'danger' }
}

const preparedCallsMatchRequest = (req, preparedCalls) =>
  preparedCalls.every(({ transaction }, index) => {
    const call = req.calls[index]
    const fromMatches =
      typeof transaction?.from === 'string' &&
      typeof req.account === 'string' &&
      transaction.from.toLowerCase() === req.account.toLowerCase()
    const toMatches = call.to
      ? typeof transaction?.to === 'string' && transaction.to.toLowerCase() === call.to.toLowerCase()
      : transaction?.to === undefined

    return (
      fromMatches &&
      transaction.chainId === req.chainId &&
      toMatches &&
      transaction.data === call.data &&
      transaction.value === call.value
    )
  })

export const preparationData = (req) => {
  const preparation = req.preparation
  if (!preparation || preparation.status === 'pending') return { status: 'pending' }
  if (preparation.status === 'failed') return { status: 'failed', reason: preparation.reason }
  if (!Array.isArray(preparation.calls) || preparation.calls.length !== req.calls.length) {
    return { status: 'failed', reason: 'Prepared transactions no longer match this batch.' }
  }
  if (!preparedCallsMatchRequest(req, preparation.calls)) {
    return { status: 'failed', reason: 'Prepared transactions no longer match this batch.' }
  }
  const total = quantity(preparation.maxFee)
  const calls = preparation.calls.map((call) => quantity(call.maxFee))
  if (total === undefined || calls.some((call) => call === undefined)) {
    return { status: 'failed', reason: 'Prepared fee evidence is invalid.' }
  }
  const sum = calls.reduce((value, call) => value + call, 0n)
  if (sum !== total) return { status: 'failed', reason: 'Prepared fee totals do not match.' }
  return { status: 'succeeded', total, calls }
}

const destination = (req, index, addressBook, accounts) => {
  const call = req.calls[index]
  if (!call?.to) return { label: 'Contract deployment', source: 'New contract' }
  const detail = req.callDetails?.[index]
  if (detail?.label) return { label: detail.label, source: detail.source, method: detail.method }
  const local = resolveLocalAddressIdentity(addressBook, accounts, call.to)
  return local ? { label: local.label, source: local.source } : { label: 'Contract', source: 'Address' }
}

const targetAccountCodeEvidence = (req, call, index) =>
  req.simulation?.accountCodeEvidence?.targets?.find(
    (target) => target.account === call.to?.toLowerCase() && target.callIndexes?.includes(index)
  )

const targetDelegationCopy = (evidence) => {
  if (evidence?.status === 'unavailable') return 'Target delegation check unavailable'
  if (evidence?.status !== 'delegated') return
  if (evidence.delegateCodeStatus === 'no-code') {
    return `Target delegates to ${shortAddress(evidence.delegate)}; RPC returned empty code`
  }
  if (evidence.delegateCodeStatus === 'unavailable') {
    return `Delegate code check unavailable for ${shortAddress(evidence.delegate)}`
  }
  if (evidence.delegateCodeStatus === 'delegated') {
    return `Target delegates to ${shortAddress(evidence.delegate)}; nested delegation is not followed`
  }
  return `Target delegates execution to ${shortAddress(evidence.delegate)}.`
}

export class WalletCallsRequest extends React.Component {
  constructor(props) {
    super(props)
    this.state = { copiedCall: -1, expandedCall: -1 }
  }

  componentWillUnmount() {
    clearTimeout(this.copyTimer)
  }

  updateDraft = (update) => {
    const draft = this.props.requestData?.walletCallsDraft
    if (!draft) return
    const next = {
      ...draft,
      calls: draft.calls.map((call) => ({ ...call }))
    }
    update(next)
    link.send(
      'nav:update',
      'panel',
      { data: { walletCallsDraft: next, walletCallsAdjustmentError: '' } },
      false
    )
  }

  copyCallAddress = (index, address) => {
    if (!address) return
    link.send('tray:clipboardData', address)
    clearTimeout(this.copyTimer)
    this.setState({ copiedCall: index })
    this.copyTimer = setTimeout(() => this.setState({ copiedCall: -1 }), 1000)
  }

  renderAdjustment() {
    const { req, chainData, requestData } = this.props
    const draft = requestData?.walletCallsDraft
    const parsed = parseWalletCallsDraft(req, draft)
    const decimals = chainData?.nativeCurrencyDecimals ?? 18
    const symbol = chainData?.nativeCurrencySymbol || '?'
    const maximums = draft?.calls?.map(walletCallMaximum) || []
    const total = maximums.every((value) => typeof value === 'bigint')
      ? maximums.reduce((sum, value) => sum + value, 0n)
      : undefined

    return (
      <div className='walletCallsSurface walletCallsAdjust'>
        <section className='walletCallsAdjustSummary'>
          <h2>Batch settings</h2>
          <div className='walletCallsAdjustControls'>
            <label className='walletCallsAdjustNonce' htmlFor='wallet-calls-starting-nonce'>
              <span>Nonce</span>
              <input
                id='wallet-calls-starting-nonce'
                className='walletCallsNonceInput wrenInput'
                aria-label='Starting nonce'
                inputMode='numeric'
                value={draft?.startingNonce || ''}
                onChange={(event) => this.updateDraft((next) => (next.startingNonce = event.target.value))}
              />
            </label>
            <div className='walletCallsAdjustTotal'>
              <span>Max batch fee</span>
              <strong>{formatNativeMaximum(total, decimals, symbol)}</strong>
            </div>
          </div>
        </section>

        <section className='walletCallsSection'>
          <div className='walletCallsSectionHeading'>
            <h3>Transactions</h3>
          </div>
          <div className='walletCallsAdjustList'>
            {(draft?.calls || []).map((call, index) => {
              const identity = destination(req, index, this.props.addressBook, this.props.accounts)
              return (
                <div className='walletCallsAdjustCall' key={index}>
                  <span className='walletCallsCallNumber'>{index + 1}</span>
                  <div>
                    <div className='walletCallsAdjustCallHeader'>
                      <div>
                        <strong>{identity.label}</strong>
                      </div>
                    </div>
                    {req.calls[index]?.to && (
                      <div className='walletCallsDestinationAddress'>{req.calls[index].to}</div>
                    )}
                    <div className='walletCallsAdjustFields'>
                      <label>
                        <span>Gas limit</span>
                        <input
                          className='wrenInput'
                          aria-label={`${identity.label} gas limit`}
                          inputMode='numeric'
                          value={call.gasLimit}
                          onChange={(event) =>
                            this.updateDraft((next) => (next.calls[index].gasLimit = event.target.value))
                          }
                        />
                      </label>
                      {call.mode === 'eip1559' ? (
                        <>
                          <label>
                            <span>Max fee</span>
                            <span className='walletCallsUnitInput wrenInputGroup'>
                              <input
                                className='wrenInput'
                                aria-label={`${identity.label} maximum fee per gas`}
                                inputMode='decimal'
                                value={call.maxFeePerGas}
                                onChange={(event) =>
                                  this.updateDraft(
                                    (next) => (next.calls[index].maxFeePerGas = event.target.value)
                                  )
                                }
                              />
                              <em>Gwei</em>
                            </span>
                          </label>
                          <label>
                            <span>Priority fee</span>
                            <span className='walletCallsUnitInput wrenInputGroup'>
                              <input
                                className='wrenInput'
                                aria-label={`${identity.label} priority fee`}
                                inputMode='decimal'
                                value={call.maxPriorityFeePerGas}
                                onChange={(event) =>
                                  this.updateDraft(
                                    (next) => (next.calls[index].maxPriorityFeePerGas = event.target.value)
                                  )
                                }
                              />
                              <em>Gwei</em>
                            </span>
                          </label>
                        </>
                      ) : (
                        <label>
                          <span>Gas price</span>
                          <span className='walletCallsUnitInput wrenInputGroup'>
                            <input
                              className='wrenInput'
                              aria-label={`${identity.label} gas price`}
                              inputMode='decimal'
                              value={call.gasPrice}
                              onChange={(event) =>
                                this.updateDraft((next) => (next.calls[index].gasPrice = event.target.value))
                              }
                            />
                            <em>Gwei</em>
                          </span>
                        </label>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          {(!parsed.valid || requestData?.walletCallsAdjustmentError) && (
            <div className='walletCallsAdjustError'>
              {requestData?.walletCallsAdjustmentError || parsed.error}
            </div>
          )}
        </section>
      </div>
    )
  }

  renderReview() {
    const { req, chainData, originName } = this.props
    const simulation = simulationLabel(req.simulation)
    const preparation = preparationData(req)
    const decimals = chainData?.nativeCurrencyDecimals ?? 18
    const symbol = chainData?.nativeCurrencySymbol || '?'

    return (
      <div className='walletCallsSurface walletCallsReview'>
        <ReviewContext origin={originName} network={chainData?.chainName || req.chainId} />
        <section className='walletCallsSummary'>
          <div>
            <h2>
              {req.calls.length} {req.calls.length === 1 ? 'transaction' : 'transactions'}
            </h2>
            <p>Sequential execution</p>
          </div>
          {req.calls.length > 1 ? (
            <div className='walletCallsAtomicWarning'>
              <strong>
                <Icon name='alert' size={17} /> Partial execution possible
              </strong>
              <span>An earlier transaction can succeed even if a later one fails.</span>
            </div>
          ) : null}
        </section>

        <HardwareContractReview
          signer={this.props.signer}
          hasCalldata={req.calls.some(({ data }) => data && data !== '0x')}
        />
        <ReviewAcknowledgements req={req} readOnly={this.props.readOnly} />

        <section className='walletCallsSection'>
          <div className='walletCallsSectionHeading'>
            <h3>Calls execute in this order</h3>
            {req.simulation?.status !== 'succeeded' ? (
              <span className={`walletCallsSimulationState walletCallsSimulationState-${simulation.tone}`}>
                {simulation.label}
              </span>
            ) : null}
          </div>
          <div className='walletCallsList'>
            {req.calls.map((call, index) => {
              const identity = destination(req, index, this.props.addressBook, this.props.accounts)
              const callSimulation = req.simulation?.calls?.[index]
              const approval = tokenApprovalReview({ ...call, from: req.account }, callSimulation)
              const targetEvidence = targetAccountCodeEvidence(req, call, index)
              const targetDelegation = targetDelegationCopy(targetEvidence)
              const maximum = preparation.status === 'succeeded' ? preparation.calls[index] : undefined
              const preparedTransaction =
                preparation.status === 'succeeded' ? req.preparation.calls[index]?.transaction : undefined
              const expanded = this.state.expandedCall === index
              return (
                <div className='walletCall' key={`${index}:${call.to || 'deployment'}`}>
                  <span className='walletCallsCallNumber'>{String(index + 1).padStart(2, '0')}</span>
                  <div className='walletCallsCallBody'>
                    <button
                      type='button'
                      className='walletCallsDestination'
                      disabled={!call.to}
                      onClick={() => this.copyCallAddress(index, call.to)}
                    >
                      <strong>{identity.label}</strong>
                      {call.to ? (
                        <div className='walletCallsDestinationAddress'>
                          <AddressIdentity
                            address={call.to}
                            complete={true}
                            matchingPositions={
                              addressSafetyTarget(req.addressSafety, call.to)?.matchingPositions
                            }
                            revealOnHover={false}
                          />
                        </div>
                      ) : (
                        <span>{identity.source}</span>
                      )}
                    </button>
                    {this.state.copiedCall === index ? (
                      <span className='signingReviewCopyStatus' role='status'>
                        Address copied
                      </span>
                    ) : null}
                    {call.to ? (
                      <AddressSafetyStatus address={call.to} assessment={req.addressSafety} />
                    ) : null}
                    <div className='walletCallsCallEvidence'>
                      <span>
                        {approvalReviewTitle(approval, req.simulation?.status === 'pending') ||
                          (identity.method ? `${identity.method} call` : 'Contract call')}
                      </span>
                      <span>Value · {formatNative(call.value, decimals, symbol)}</span>
                      <button
                        type='button'
                        aria-label={`Call ${index + 1} details`}
                        aria-expanded={expanded}
                        onClick={() => this.setState({ expandedCall: expanded ? -1 : index })}
                      >
                        Details {expanded ? '⌃' : '›'}
                      </button>
                    </div>
                    {approval ? (
                      <ReviewApprovalArguments approval={approval} assessment={req.addressSafety} />
                    ) : null}
                    {targetDelegation && (
                      <div
                        className={
                          targetEvidence.status === 'delegated' &&
                          targetEvidence.delegateCodeStatus === 'contract'
                            ? 'walletCallsTargetDelegation walletCallsTargetDelegation-danger'
                            : 'walletCallsTargetDelegation'
                        }
                        role='status'
                        aria-label={
                          targetEvidence.status === 'delegated'
                            ? `Call ${index + 1} target ${targetEvidence.account} delegates execution to ${targetEvidence.delegate}.`
                            : `Call ${index + 1} target ${targetEvidence.account}. Target delegation check unavailable.`
                        }
                      >
                        <strong>{targetDelegation}</strong>
                        {expanded &&
                          targetEvidence.status === 'delegated' &&
                          targetEvidence.delegateCodeStatus === 'no-code' && (
                            <span>
                              The configured RPC returned empty code for this delegate. Precompiles can
                              execute without bytecode, and code lookup alone cannot distinguish them from
                              empty accounts.
                            </span>
                          )}
                        {expanded &&
                          targetEvidence.status === 'delegated' &&
                          targetEvidence.delegateCodeStatus === 'delegated' && (
                            <span>
                              EIP-7702 resolves only the first delegate address; it does not follow this
                              delegate’s delegation.
                            </span>
                          )}
                        {expanded &&
                          targetEvidence.status === 'delegated' &&
                          targetEvidence.delegateCodeStatus === 'contract' && (
                            <span>
                              This call runs code from {targetEvidence.delegate} in the target account’s
                              context.
                            </span>
                          )}
                        {expanded && targetEvidence.status === 'unavailable' && targetEvidence.reason && (
                          <span>{targetEvidence.reason}</span>
                        )}
                      </div>
                    )}
                    {expanded && (
                      <div className='walletCallsCalldata'>
                        {preparedTransaction ? (
                          <div>
                            Gas limit · {formatInteger(preparedTransaction.gasLimit)}
                            <br />
                            Max rate ·{' '}
                            {formatGwei(
                              quantity(preparedTransaction.type) === 2n
                                ? preparedTransaction.maxFeePerGas
                                : preparedTransaction.gasPrice
                            )}
                          </div>
                        ) : null}
                        <div>Calldata · {(call.data.length - 2) / 2} bytes</div>
                        {call.data}
                        <div>
                          Maximum fee ·{' '}
                          {maximum === undefined
                            ? 'Unavailable'
                            : formatNativeMaximum(maximum, decimals, symbol)}
                        </div>
                      </div>
                    )}
                    {callSimulation && callSimulation.status !== 'succeeded' && (
                      <div className='walletCallsCallWarning'>
                        Simulation: {callSimulation.status}
                        {callSimulation.gasUsed ? ` · gas used ${formatInteger(callSimulation.gasUsed)}` : ''}
                        {callSimulation.reason ? ` · ${callSimulation.reason}` : ''}
                      </div>
                    )}
                    {callSimulation && (
                      <>
                        {approval?.allowance ? <SimulationAllowance simulation={callSimulation} /> : null}
                        {(callSimulation.effects?.length || callSimulation.effectsTruncated) && (
                          <SimulationEffects account={req.account} simulation={callSimulation} />
                        )}
                      </>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        {req.simulation?.delegation?.status === 'delegated' && (
          <div className='walletCallsEvidenceWarning walletCallsEvidenceWarning-danger' role='alert'>
            <Icon name='alert' size={17} />
            <span>Wallet-call batches from delegated sending accounts are not supported.</span>
          </div>
        )}

        {req.simulation?.accountCodeEvidence?.sender.status === 'unavailable' && (
          <div className='walletCallsEvidenceWarning' role='alert'>
            <Icon name='alert' size={17} />
            <span>
              Sending account delegation check unavailable.{' '}
              {req.simulation.accountCodeEvidence.sender.reason || ''}
            </span>
          </div>
        )}

        {(preparation.status === 'failed' ||
          simulation.tone === 'danger' ||
          simulation.tone === 'warning') && (
          <div className='walletCallsEvidenceWarning' role='alert'>
            <Icon name='alert' size={17} />
            <span>
              {preparation.reason ||
                req.simulation?.delegation?.reason ||
                req.simulation?.reason ||
                simulation.label}
            </span>
          </div>
        )}
      </div>
    )
  }

  render() {
    return this.props.step === 'adjustWalletCalls' ? this.renderAdjustment() : this.renderReview()
  }
}

export default WalletCallsRequest
