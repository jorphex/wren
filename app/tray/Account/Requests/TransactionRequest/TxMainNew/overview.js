import { useContext } from 'react'
import ExternalServicesContext from '../../../../../../resources/Components/ExternalServicesContext'
import { externalServiceEnabled } from '../../../../../../resources/domain/externalServices'
import link from '../../../../../../resources/link'
import EnsOverview from '../../Ens'

import AssetMark from '../../../../../../resources/Components/AssetMark'

import { Cluster, ClusterRow, ClusterValue } from '../../../../../../resources/Components/Cluster'
import { DisplayValue } from '../../../../../../resources/Components/DisplayValue'
import { ReviewContext, approvalReviewTitle } from '../../../../../../resources/Components/SigningReview'
import BigNumber from 'bignumber.js'
import {
  hasSimulationEffects,
  isBroadTokenAuthorityEffect
} from '../../../../../../resources/domain/transaction/effects'
import { summarizeAccessList } from '../../../../../../resources/domain/transaction/accessList'
import { tokenApprovalReview } from '../../../../../../resources/domain/transaction/allowance'
import { privacyPoolReviewCall } from '../../../../../../resources/domain/privacyPoolContracts'
import { transactionAccountCodeEvidence } from '../ViewData/effects'

const SimpleContractCallOverview = ({ method }) => {
  const body = method ? `Call ${method}` : 'Call contract'

  return <div className='_txDescriptionSummaryLine'>{body}</div>
}

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

export const getExpectedAssetChanges = (simulation, account) => {
  if (!hasSimulationEffects(simulation)) return []
  const selected = account?.toLowerCase()
  if (!selected) return []
  return (simulation.effects || []).filter(
    (effect) => effect.type === 'transfer' && (effect.from === selected || effect.to === selected)
  )
}

export const getExpectedNativeBalanceChange = (simulation, account) => {
  if (simulation?.nativeBalanceChanges?.status !== 'succeeded') return null
  const selected = account?.toLowerCase()
  const changes = simulation.nativeBalanceChanges.changes
  if (!selected || !Array.isArray(changes)) return null
  return (
    changes.find(
      (change) => change.account?.toLowerCase() === selected && !BigNumber(change.change).isZero()
    ) || null
  )
}

function summarizeTransfers(effects, account) {
  const groups = new Map()
  for (const effect of effects) {
    if (effect.from === effect.to) continue
    const direction =
      effect.from === ZERO_ADDRESS ? 'Minted' : effect.to === ZERO_ADDRESS ? 'Burned' : 'Transfer'
    const quantity = effect.standard === 'erc721' ? '1' : effect.amount
    if (!/^[0-9]{1,78}$/.test(quantity || '')) continue
    const key = [effect.standard, effect.token, effect.tokenId, direction].join(':')
    const group = groups.get(key) || { key, effect, direction, total: 0n }
    group.total += effect.to === account ? BigInt(quantity) : -BigInt(quantity)
    groups.set(key, group)
  }
  return [...groups.values()]
    .filter(({ total }) => total !== 0n)
    .map(({ key, effect, direction, total }) => ({
      key,
      change: effect,
      direction: direction === 'Transfer' ? (total > 0n ? 'Received' : 'Sent') : direction,
      incoming: total > 0n,
      amount: (total > 0n ? total : -total).toString()
    }))
    .sort((left, right) => Number(left.incoming) - Number(right.incoming))
}

export const BalanceChanges = ({ account, req, simulation, symbol, tokenFor, setup }) => {
  const accountAddress = account?.toLowerCase() || ''
  const changes = summarizeTransfers(getExpectedAssetChanges(simulation, account), accountAddress)
  const tracedNativeChange = getExpectedNativeBalanceChange(simulation, account)
  const nativeIncoming = Boolean(tracedNativeChange && !String(tracedNativeChange.change).startsWith('-'))
  const parsedNativeValue = BigNumber(req.data.value || '0')
  const sentNativeValue =
    !tracedNativeChange &&
    req.classification !== 'NATIVE_TRANSFER' &&
    !parsedNativeValue.isNaN() &&
    !parsedNativeValue.isZero()
      ? req.data.value
      : null
  const tokenChangesUnavailable =
    req.classification === 'CONTRACT_CALL' &&
    simulation?.status === 'succeeded' &&
    simulation.advancedChecks?.status !== 'pending' &&
    !hasSimulationEffects(simulation)
  const partial = Boolean(simulation?.effectsTruncated || simulation?.nativeBalanceChanges?.truncated)
  if (
    !setup &&
    !tracedNativeChange &&
    !sentNativeValue &&
    !changes.length &&
    !partial &&
    !tokenChangesUnavailable
  )
    return null
  const hasEstimate = tracedNativeChange || changes.length
  let title = 'Token preview unavailable'
  if (setup) title = 'Wallet setup'
  else if (partial) title = 'Partial estimate'
  else if (hasEstimate) title = 'Estimated changes'
  else if (sentNativeValue) title = 'Transaction value'

  return (
    <ClusterRow className='transactionReviewAssetChanges'>
      <ClusterValue>
        <div className='transactionReviewAssetChangesInner'>
          <div className='transactionReviewAssetChangesHeader'>
            <strong>{title}</strong>
          </div>
          {setup && !hasEstimate ? <span>Network fee applies.</span> : null}
          {(tracedNativeChange || sentNativeValue) && !nativeIncoming ? (
            <div className='transactionReviewAssetChange transactionReviewAssetChangeOutgoing'>
              <span className='transactionReviewAssetChangeIdentity'>
                <strong>
                  <span className='transactionReviewScreenReaderOnly'>You send </span>
                  {symbol}
                </strong>
              </span>
              <span className='transactionReviewAssetChangeAmount'>
                <span aria-hidden='true'>−</span>
                <DisplayValue
                  type='ether'
                  value={
                    tracedNativeChange ? String(tracedNativeChange.change).replace(/^-/, '') : sentNativeValue
                  }
                  valueDataParams={{ decimals: 18 }}
                  currencySymbol={symbol}
                  currencySymbolPosition='last'
                />
              </span>
            </div>
          ) : null}
          {changes.map(({ key, change, direction, incoming, amount }) => {
            const token = change.standard === 'erc20' ? tokenFor?.(change.token) : undefined
            const hasDecimals =
              Number.isInteger(token?.decimals) && token.decimals >= 0 && token.decimals <= 255
            const action =
              direction === 'Minted'
                ? 'You mint'
                : direction === 'Burned'
                  ? 'You burn'
                  : incoming
                    ? 'You receive'
                    : 'You send'
            return (
              <div
                className={`transactionReviewAssetChange transactionReviewAssetChange${incoming ? 'Incoming' : 'Outgoing'}`}
                key={key}
              >
                <span className='transactionReviewAssetChangeIdentity'>
                  <strong title={change.token}>
                    <span className='transactionReviewScreenReaderOnly'>{`${action} `}</span>
                    {token?.name || token?.symbol || `${change.token.slice(0, 8)}…`}
                  </strong>
                </span>
                <span className='transactionReviewAssetChangeAmount'>
                  <span aria-hidden='true'>{incoming ? '+' : '−'}</span>
                  {hasDecimals ? (
                    <DisplayValue
                      type='ether'
                      value={amount}
                      valueDataParams={{ decimals: token.decimals }}
                      currencySymbol={token.symbol}
                      currencySymbolPosition='last'
                    />
                  ) : change.tokenId !== undefined ? (
                    <span>
                      {change.standard === 'erc721' ? `#${change.tokenId}` : `${amount} × #${change.tokenId}`}
                    </span>
                  ) : (
                    <span>{`${amount} base units`}</span>
                  )}
                </span>
              </div>
            )
          })}
          {tracedNativeChange && nativeIncoming ? (
            <div className='transactionReviewAssetChange transactionReviewAssetChangeIncoming'>
              <span className='transactionReviewAssetChangeIdentity'>
                <strong>
                  <span className='transactionReviewScreenReaderOnly'>You receive </span>
                  {symbol}
                </strong>
              </span>
              <span className='transactionReviewAssetChangeAmount'>
                <span aria-hidden='true'>+</span>
                <DisplayValue
                  type='ether'
                  value={String(tracedNativeChange.change)}
                  valueDataParams={{ decimals: 18 }}
                  currencySymbol={symbol}
                  currencySymbolPosition='last'
                />
              </span>
            </div>
          ) : null}
          {changes.length || (!setup && tokenChangesUnavailable && title !== 'Token preview unavailable') ? (
            <span className='transactionReviewAssetChangesDisclaimer'>
              {tokenChangesUnavailable ? 'Token preview unavailable' : 'From token events'}
            </span>
          ) : null}
        </div>
      </ClusterValue>
    </ClusterRow>
  )
}

export const ApproveOverview = ({ amount, decimals, symbol }) => {
  const isRevoke = BigNumber(amount).isZero()
  return (
    <div className='transactionReviewApprovalSummary'>
      {isRevoke ? (
        <span>{`Revoke Approval for ${symbol}`}</span>
      ) : (
        <>
          <span>{'Approve'}</span>
          <DisplayValue
            type='ether'
            value={amount}
            valueDataParams={{ decimals }}
            currencySymbol={symbol}
            currencySymbolPosition='last'
          />
        </>
      )}
    </div>
  )
}

export const TransactionSummary = ({ origin, network, background, children }) => (
  <ClusterRow>
    <ClusterValue style={{ background }}>
      <div className='_txDescription'>
        <div className='_txDescriptionSummary'>
          <ReviewContext origin={origin} network={network} />
          <div className='_txDescriptionSummaryMain'>{children}</div>
        </div>
      </div>
    </ClusterValue>
  </ClusterRow>
)

export const TransactionTransferOverview = ({
  label,
  asset,
  amount,
  symbol,
  decimals,
  currencyRate,
  isTestnet,
  displayFullPrecision,
  caption
}) => {
  const pricesEnabled = externalServiceEnabled(useContext(ExternalServicesContext), 'prices')
  const showFiat =
    pricesEnabled && !isTestnet && Number.isFinite(currencyRate?.price) && currencyRate.price > 0
  return (
    <div className='_txDescriptionTransfer'>
      <span className='_txDescriptionAction'>{label}</span>
      <div className='transactionReviewAmountLine'>
        {asset ? <AssetMark asset={asset} className='transactionReviewAssetMark' showChain={false} /> : null}
        <DisplayValue
          type='ether'
          value={amount}
          valueDataParams={{ decimals, displayFullPrecision }}
          currencySymbol={symbol}
          currencySymbolPosition='last'
        />
      </div>
      {showFiat || caption ? (
        <div className='_txDescriptionFiat'>
          {showFiat ? (
            <>
              <span aria-hidden='true'>≈</span>
              <DisplayValue
                type='fiat'
                value={amount}
                valueDataParams={{ currencyRate, decimals, isTestnet }}
                currencySymbol='$'
              />
            </>
          ) : null}
          {caption ? (
            <span className='transactionReviewAmountCaption'>
              {showFiat ? '· ' : null}
              {caption}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

const SendOverview = ({ req, amount, ...props }) => (
  <TransactionTransferOverview label='Send' amount={amount || req.data.value} {...props} />
)

export const YearnOverview = ({ action, vaultName, amountRaw, symbol, decimals, asset }) => {
  const unlimitedApproval =
    action === 'approve' &&
    amountRaw === '115792089237316195423570985008687907853269984665640564039457584007913129639935'
  const labels = {
    approve:
      amountRaw === '0'
        ? 'Revoke Yearn approval'
        : unlimitedApproval
          ? 'Unlimited Yearn approval'
          : 'Approve Yearn vault',
    deposit: 'Deposit into Yearn',
    withdraw: 'Withdraw from Yearn',
    stake: 'Stake Yearn position',
    'start-cooldown': 'Start Yearn cooldown',
    'cancel-cooldown': 'Cancel Yearn cooldown'
  }
  return (
    <div>
      <span>{labels[action] || 'Yearn vault action'}</span>
      {amountRaw !== undefined && decimals !== undefined ? (
        <div className='transactionReviewAmountLine'>
          {asset && ['deposit', 'withdraw'].includes(action) ? (
            <AssetMark asset={asset} className='transactionReviewAssetMark' showChain={false} />
          ) : null}
          <DisplayValue
            type='ether'
            value={amountRaw}
            valueDataParams={{ decimals }}
            currencySymbol={symbol || ''}
            currencySymbolPosition='last'
          />
        </div>
      ) : (
        <span>{vaultName}</span>
      )}
    </div>
  )
}

const DeployContractOverview = () => <div>Deploy contract</div>
const DataOverview = () => <div>Send contract data</div>

export const ReplacementNotice = ({ replacement }) => {
  if (!replacement) return null
  const hash = replacement.originalHash
  const shortHash = `${hash.slice(0, 10)}…${hash.slice(-8)}`
  return (
    <ClusterRow>
      <ClusterValue>
        <div className='_txMainTag' role='status' aria-live='polite'>
          {replacement.kind === 'cancel'
            ? `Cancellation attempt for ${shortHash}. This self-transfer only cancels it if this transaction confirms first.`
            : `Speed-up attempt for ${shortHash}. This transaction uses the same nonce and must confirm first.`}
        </div>
      </ClusterValue>
    </ClusterRow>
  )
}

export const ReplacementAssessment = ({ status }) => {
  if (!status?.replacement) return null
  return status.possible ? (
    <ClusterRow>
      <ClusterValue>
        <div className='_txMainTag _txMainTagGood' role='status' aria-live='polite'>
          Valid replacement
        </div>
      </ClusterValue>
    </ClusterRow>
  ) : (
    <ClusterRow>
      <ClusterValue>
        <div className='_txMainTag _txMainTagBad' role='alert'>
          {status.notice || 'Invalid duplicate'}
        </div>
      </ClusterValue>
    </ClusterRow>
  )
}

const ContractCallOverview = ({ req, assetContext = {} }) => {
  const { decodedData: { method } = {} } = req
  return renderRecognizedActions(req, assetContext) || <SimpleContractCallOverview method={method} />
}

const actionOverviews = {
  'erc20:transfer': SendOverview,
  'erc20:approve': ApproveOverview,
  yearn: YearnOverview,
  ens: EnsOverview
}

const renderActionOverview = (action, index, req, assetContext) => {
  const { id = '', data } = action
  const key = id + index
  const [_actionClass, actionType] = id.split(':')
  const ActionOverview = actionOverviews[id] || actionOverviews[_actionClass] || SimpleContractCallOverview

  const asset =
    id === 'erc20:transfer'
      ? { ...assetContext, address: req.data.to, symbol: data.symbol }
      : _actionClass === 'yearn'
        ? {
            ...assetContext,
            address: data.token,
            artworkKey: data.vaultId,
            chainId: data.chainId || assetContext.chainId,
            symbol: data.symbol
          }
        : undefined

  return <ActionOverview asset={asset} key={key} type={actionType} {...{ ...data }} />
}

function renderRecognizedActions(req, assetContext) {
  const { recognizedActions: actions = [] } = req

  return !actions.length ? (
    <SimpleContractCallOverview method={req.decodedData?.method} />
  ) : (
    actions.map((action, index) => renderActionOverview(action, index, req, assetContext))
  )
}

const simulationLabels = {
  pending: 'Checking transaction',
  reverted: 'Simulation reverted',
  unavailable: 'Preview unavailable',
  failed: 'Simulation failed'
}

export function getSimulationPresentation(simulation) {
  if (!simulation || (simulation.status !== 'succeeded' && !simulationLabels[simulation.status])) return null

  const label =
    simulation.status === 'succeeded'
      ? simulation.source === 'eth_call'
        ? 'Basic simulation complete'
        : 'Simulation completed'
      : simulationLabels[simulation.status]
  const className =
    simulation.status === 'succeeded'
      ? '_txMainTagGood'
      : simulation.status === 'reverted' || simulation.status === 'failed'
        ? '_txMainTagBad'
        : '_txMainTagWarning'

  return {
    className,
    label
  }
}

export function getAdvancedChecksPresentation(simulation) {
  if (simulation?.advancedChecks?.status === 'pending') {
    return { className: '_txMainTagQuiet', label: 'Additional checks pending' }
  }
  if (simulation?.advancedChecks?.status === 'partly-unavailable') {
    return { className: '_txMainTagWarning', label: 'Partial preview' }
  }
  return null
}

export function getSimulationEffectsPresentation(simulation, account) {
  if (!hasSimulationEffects(simulation)) return null

  const effects = simulation.effects || []
  if (!effects.length && !simulation.effectsTruncated) return null

  const broadApproval = effects.some((effect) => isBroadTokenAuthorityEffect(effect, account))
  return {
    broadApproval,
    truncated: Boolean(simulation.effectsTruncated)
  }
}

export function getCallTracePresentation(simulation) {
  const evidence = simulation?.callTrace
  if (!evidence || (!evidence.calls.length && !evidence.truncated)) return null

  const count = evidence.calls.length
  const creations = evidence.calls.filter((call) => call.type === 'CREATE' || call.type === 'CREATE2').length
  const failures = evidence.calls.filter((call) => call.failure).length
  const details = [
    creations ? `${creations} creation${creations === 1 ? '' : 's'}` : '',
    failures ? `${failures} failed` : ''
  ].filter(Boolean)

  return {
    className: failures ? '_txMainTagBad' : '_txMainTagWarning',
    label: `${count} RPC-reported execution trace${count === 1 ? '' : 's'}${
      details.length ? ` (${details.join(', ')})` : ''
    }${evidence.truncated ? ' (truncated)' : ''}`
  }
}

export function getProxyImplementationChangesPresentation(simulation) {
  const evidence = simulation?.proxyImplementationCheck
  if (evidence?.status !== 'succeeded' || !evidence.changes.length) return null

  const count = evidence.changes.length
  return {
    className: '_txMainTagBad',
    label: `RPC reports ${evidence.truncated ? 'at least ' : ''}${count} net ERC-1967 implementation slot change${
      count === 1 ? '' : 's'
    }${evidence.truncated ? ' (truncated)' : ''}`
  }
}

export function getAllowancePresentation(simulation) {
  const allowance = simulation?.allowance
  if (!allowance) return null

  if (allowance.currentAmount === allowance.requestedAmount) {
    return { className: '_txMainTagGood', label: 'RPC reports allowance already matches request' }
  }
  if (allowance.currentAmount === '0') {
    return { className: '_txMainTagWarning', label: 'RPC reports no current token allowance' }
  }
  if (allowance.requestedAmount === '0') {
    return { className: '_txMainTagGood', label: 'RPC reports existing token allowance will be revoked' }
  }

  return { className: '_txMainTagBad', label: 'RPC reports a different nonzero token allowance' }
}

export function getDelegationPresentation(simulation) {
  const { sender, target } = transactionAccountCodeEvidence(simulation)
  if (target?.status === 'delegated' && target.delegate) {
    if (target.delegateCodeStatus === 'no-code') {
      return {
        className: '_txMainTagWarning',
        label: `Target delegates to ${target.delegate}; RPC returned empty code`
      }
    }
    if (target.delegateCodeStatus === 'unavailable') {
      return {
        className: '_txMainTagWarning',
        label: `Delegate code check unavailable for ${target.delegate}`
      }
    }
    if (target.delegateCodeStatus === 'delegated') {
      return {
        className: '_txMainTagWarning',
        label: `Target delegates to ${target.delegate}; nested delegation is not followed`
      }
    }
    return {
      className: '_txMainTagBad',
      label: `Recipient delegates execution to ${target.delegate}.`
    }
  }
  if (target?.status === 'unavailable') {
    return { className: '_txMainTagWarning', label: 'Recipient delegation check unavailable' }
  }
  if (sender?.status === 'delegated' && sender.delegate) {
    return {
      className: '_txMainTagBad',
      label: `Sending account delegated to ${sender.delegate}`
    }
  }
  if (sender?.status === 'unavailable') {
    return { className: '_txMainTagWarning', label: 'Sending account delegation check unavailable' }
  }

  return null
}

export function getAccessListPresentation(transaction) {
  const summary = summarizeAccessList(transaction?.accessList)
  if (!summary) return null

  const entryLabel = `${summary.entries} address${summary.entries === 1 ? '' : 'es'}`
  const keyLabel = `${summary.storageKeys} storage key${summary.storageKeys === 1 ? '' : 's'}`
  return { className: '_txMainTagWarning', label: `Access list: ${entryLabel}, ${keyLabel}` }
}

export function getReviewStatusPresentation(presentations) {
  const severity = {
    _txMainTagBad: 3,
    _txMainTagWarning: 2,
    _txMainTagGood: 1
  }
  const selected = presentations
    .filter(Boolean)
    .map((presentation, index) => ({ ...presentation, index }))
    .sort((left, right) =>
      severity[right.className] === severity[left.className]
        ? left.index - right.index
        : (severity[right.className] || 0) - (severity[left.className] || 0)
    )[0]
  if (!selected) return null
  return { className: selected.className, label: selected.label }
}

const BaseOverviews = {
  CONTRACT_DEPLOY: DeployContractOverview,
  CONTRACT_CALL: ContractCallOverview,
  SEND_DATA: DataOverview,
  NATIVE_TRANSFER: SendOverview
}

const poolReview = {
  setAuthPolicy: {
    title: 'Set spending policy',
    detail: 'Sets how this wallet authorizes Privacy Pools spending.',
    setup: true
  },
  setViewingKey: {
    title: 'Register viewing key',
    detail: 'Registers the public key used to receive shielded funds.',
    setup: true
  },
  depositExactSharesNative: { title: 'Shield ETH' },
  depositExactShares: { title: 'Shield USDC' }
}

export const TransactionDataRow = ({ method }) => (
  <button
    type='button'
    className='signingReviewDataLink transactionReviewDataRow'
    aria-label='View transaction data'
    onClick={() => link.send('nav:update', 'panel', { data: { step: 'viewData' } })}
  >
    <span>Contract data</span>
    <span>{method || 'Review'} ›</span>
  </button>
)

const TxOverview = ({
  req,
  chainName,
  chainColor,
  symbol,
  originName,
  replacementStatus,
  simple,
  valueColor,
  currencyRate,
  isTestnet,
  tokenFor
}) => {
  const { data: tx = {}, classification } = req
  const simulation = getSimulationPresentation(req.simulation)
  const visibleSimulation = req.simulation?.status === 'succeeded' ? null : simulation
  const advancedChecks = getAdvancedChecksPresentation(req.simulation)
  const simulationEffects = getSimulationEffectsPresentation(req.simulation, req.account)
  const innerCallFailed = req.simulation?.callTrace?.calls.some((call) => call.failure)
  const tokenApproval = tokenApprovalReview(tx, req.simulation)
  const allowance = tokenApproval?.allowance ? getAllowancePresentation(req.simulation) : null
  const tokenCallReturnedFalse =
    req.simulation?.returnDataKind === 'abi-bool-false' &&
    (tokenApproval?.kind === 'erc20' ||
      req.recognizedActions?.some(({ id }) => id === 'erc20:revoke' || id === 'erc20:transfer'))
  const reviewStatus = getReviewStatusPresentation([
    tokenCallReturnedFalse ? { className: '_txMainTagBad', label: 'Token call returned false' } : null,
    simulationEffects?.broadApproval
      ? { className: '_txMainTagBad', label: 'RPC reports broad token approval' }
      : null,
    getProxyImplementationChangesPresentation(req.simulation),
    getDelegationPresentation(req.simulation),
    allowance?.className === '_txMainTagBad' ? allowance : null,
    innerCallFailed ? getCallTracePresentation(req.simulation) : null
  ])
  const previewStatus = visibleSimulation || advancedChecks

  const Description = BaseOverviews[classification]
  const pool = poolReview[privacyPoolReviewCall(req)]
  const poolOverview = pool ? (
    <div className='_txDescriptionSummaryLine'>
      {pool.title}
      {pool.detail ? <span className='transactionReviewPoolDetail'>{pool.detail}</span> : null}
    </div>
  ) : null
  const chainId = typeof tx.chainId === 'string' ? Number.parseInt(tx.chainId, 16) : Number(tx.chainId)
  const assetContext = { chainId, primaryColor: chainColor }
  const approvalSummary = req.approvalRevocation
    ? {
        'nft-token': 'Revoke NFT token approval',
        permit2: 'Revoke Permit2 allowance',
        'nft-operator': 'Revoke NFT operator approval'
      }[req.approvalRevocation.kind]
    : !req.recognizedActions?.some(({ id }) => id.startsWith('yearn:'))
      ? approvalReviewTitle(tokenApproval, req.simulation?.status === 'pending')
      : undefined

  if (simple) {
    return (
      <div className='txDescriptionSummaryStandalone'>
        <span className='txDescriptionSummaryStandaloneWrap'>
          {poolOverview || approvalSummary || <Description req={req} decimals={18} symbol={symbol} />}
        </span>
      </div>
    )
  } else {
    return (
      <Cluster className='transactionReviewOverview'>
        <TransactionSummary origin={originName} network={chainName} background={valueColor}>
          {poolOverview ||
            (approvalSummary ? (
              <div>{approvalSummary}</div>
            ) : (
              <Description
                req={req}
                decimals={18}
                symbol={symbol}
                currencyRate={currencyRate}
                isTestnet={isTestnet}
                asset={
                  classification === 'NATIVE_TRANSFER' ? { ...assetContext, native: true, symbol } : undefined
                }
                assetContext={assetContext}
              />
            ))}
        </TransactionSummary>
        {(previewStatus || reviewStatus) && (
          <ClusterRow className='transactionReviewStatusRow'>
            <ClusterValue>
              <div className='transactionReviewSummaryStatus' role='status' aria-live='polite'>
                {reviewStatus ? <span className={reviewStatus.className}>{reviewStatus.label}</span> : null}
                {previewStatus ? (
                  <span className={previewStatus.className}>{previewStatus.label}</span>
                ) : null}
              </div>
            </ClusterValue>
          </ClusterRow>
        )}
        <ReplacementNotice replacement={req.replacement} />
        <ReplacementAssessment status={replacementStatus} />
        <BalanceChanges
          account={req.account}
          req={req}
          simulation={req.simulation}
          setup={pool?.setup}
          symbol={symbol}
          tokenFor={tokenFor}
        />
      </Cluster>
    )
  }
}

export default TxOverview
