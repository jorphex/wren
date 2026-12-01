import { useEffect, useRef } from 'react'

import Icon from '../../../../../resources/Components/Icon'
import Toggle from '../../../../../resources/Components/Toggle'
import link from '../../../../../resources/link'
import ChainIdentityMark from '../../../../../resources/Components/ChainIdentityMark'

export const NetworkEditorField = ({
  label,
  value,
  onChange,
  onBlur,
  status,
  error,
  technical = false,
  readOnly = false,
  inputMode
}) => {
  const id = `network-${label.toLowerCase().replace(/\s+/g, '-')}`
  const statusId = `${id}-status`

  return (
    <label className={error ? 'networkEditorField networkEditorFieldError' : 'networkEditorField'}>
      <span className='networkEditorFieldLabel'>
        <span>{label}</span>
        {status && (
          <span
            id={statusId}
            role='status'
            aria-live='polite'
            className={
              error ? 'networkEditorFieldStatus networkEditorFieldStatusError' : 'networkEditorFieldStatus'
            }
          >
            {status}
          </span>
        )}
      </span>
      <input
        id={id}
        aria-describedby={status ? statusId : undefined}
        aria-label={label}
        aria-invalid={error || undefined}
        className={
          technical
            ? 'networkEditorInput networkEditorInputTechnical wrenInput'
            : 'networkEditorInput wrenInput'
        }
        inputMode={inputMode}
        readOnly={readOnly}
        spellCheck='false'
        value={value ?? ''}
        onBlur={onBlur}
        onChange={(event) => onChange?.(event.target.value)}
      />
    </label>
  )
}

export const NetworkEditorToggle = ({ label, checked, disabled = false, onChange }) => (
  <div className='networkEditorToggleRow'>
    <span>{label}</span>
    <Toggle checked={checked} disabled={disabled} label={label} onChange={onChange} />
  </div>
)

export const NetworkEditorActions = ({ primaryLabel, primaryEnabled, onCancel, onPrimary, onRemove }) => (
  <div className='networkEditorFooter'>
    <div className='networkEditorFooterActions'>
      <button
        type='button'
        className='networkEditorCancel wrenControl wrenControlSecondary'
        onClick={onCancel}
      >
        Cancel
      </button>
      <button
        type='button'
        className='networkEditorSubmit wrenControl wrenControlPrimary'
        disabled={!primaryEnabled}
        onClick={onPrimary}
      >
        {primaryLabel}
      </button>
    </div>
    {onRemove && (
      <button type='button' className='networkEditorRemove wrenControl wrenControlDanger' onClick={onRemove}>
        Remove network
      </button>
    )}
  </div>
)

const endpointStatus = (endpoint, localStatus) => {
  if (localStatus) return localStatus
  if (!endpoint.on) return ''
  if (endpoint.status === 'connected') return 'Connected'
  if (endpoint.status === 'standby') return 'Not checked'
  if (['loading', 'pending', 'syncing'].includes(endpoint.status)) return 'Checking connection…'
  if (endpoint.status === 'chain mismatch') return 'Wrong network'
  if (['disconnected', 'error'].includes(endpoint.status)) return 'Can’t connect'
  return 'Not checked'
}

const endpointStatusPresentation = (endpoint, status, index) => {
  const latency = Number(endpoint.latencyMs)
  const label = status || 'Off'
  const latencyDetail =
    Number.isFinite(latency) && ['Connected', 'Not checked'].includes(label)
      ? `, ${Math.round(latency)} milliseconds`
      : ''
  const accessibleLabel = `RPC endpoint ${index + 1}: ${label}${latencyDetail}`
  const visibleLabel = `${label}${latencyDetail ? ` · ${Math.round(latency)} ms` : ''}`

  if (label === 'Connected') {
    return { accessibleLabel, icon: 'check', tone: 'connected', visibleLabel }
  }
  if (label === 'Checking connection…') {
    return { accessibleLabel, icon: 'sync', tone: 'checking', visibleLabel }
  }
  if (['Can’t connect', 'Wrong network', 'Enter a valid RPC URL.', 'Use an HTTPS RPC URL.'].includes(label)) {
    return { accessibleLabel, icon: 'alert', tone: 'error', visibleLabel }
  }

  return { accessibleLabel, icon: 'pending', tone: endpoint.on ? 'standby' : 'off', visibleLabel }
}

export const RpcEndpointLedger = ({
  endpoints,
  values,
  statuses = {},
  onValueChange,
  onCommit,
  onToggle,
  onMove,
  onAdd,
  onRemove,
  showToggles = true
}) => {
  const endpointRows = useRef(new Map())
  const pendingFocusId = useRef()

  useEffect(() => {
    if (!pendingFocusId.current) return
    const row = endpointRows.current.get(pendingFocusId.current)
    const target = row?.querySelector('.rpcEndpointRemove') || row?.querySelector('.rpcEndpointInput')
    target?.focus()
    pendingFocusId.current = undefined
  }, [endpoints])

  const removeEndpoint = (endpointId, index) => {
    pendingFocusId.current = endpoints[index + 1]?.id || endpoints[index - 1]?.id
    onRemove(endpointId)
  }

  return (
    <section className='rpcEndpointSection' aria-labelledby='rpc-endpoints-title'>
      <div className='rpcEndpointHeading'>
        <div>
          <h2 id='rpc-endpoints-title'>RPC endpoints</h2>
          <p>Wren uses endpoints in order and tries the next one only if the current endpoint fails.</p>
        </div>
      </div>
      <div className='rpcEndpointLedger'>
        {endpoints.map((endpoint, index) => {
          const status = endpointStatus(endpoint, statuses[endpoint.id])
          const statusPresentation = endpointStatusPresentation(endpoint, status, index)
          const error = statusPresentation.tone === 'error'
          const statusId = `rpc-endpoint-status-${endpoint.id}`
          const rowClass = [
            'rpcEndpointRow',
            endpoint.on ? '' : 'rpcEndpointRowOff',
            showToggles ? '' : 'rpcEndpointRowNoToggle'
          ]
            .filter(Boolean)
            .join(' ')
          return (
            <div
              className={rowClass}
              key={endpoint.id}
              ref={(node) => {
                if (node) endpointRows.current.set(endpoint.id, node)
                else endpointRows.current.delete(endpoint.id)
              }}
            >
              <span className='rpcEndpointOrder'>{index + 1}</span>
              <span
                aria-hidden='true'
                className={`rpcEndpointState rpcEndpointState-${statusPresentation.tone}`}
                title={statusPresentation.accessibleLabel}
              >
                <Icon name={statusPresentation.icon} size={13} />
              </span>
              <label className='rpcEndpointInputWrap'>
                <input
                  aria-describedby={statusId}
                  aria-label={`RPC URL ${index + 1}`}
                  aria-invalid={error || undefined}
                  className='rpcEndpointInput wrenInput'
                  spellCheck='false'
                  value={values[endpoint.id] ?? ''}
                  onBlur={() => onCommit(endpoint.id)}
                  onChange={(event) => onValueChange(endpoint.id, event.target.value.replace(/\s+/g, ''))}
                />
                <span
                  className={`rpcEndpointStatus rpcEndpointStatus-${statusPresentation.tone}`}
                  id={statusId}
                  role='status'
                >
                  {statusPresentation.visibleLabel}
                </span>
              </label>
              <div className='rpcEndpointMove'>
                <button
                  type='button'
                  aria-label={`Move RPC endpoint ${index + 1} up`}
                  title={`Move RPC endpoint ${index + 1} up`}
                  disabled={index === 0}
                  onClick={() => onMove(endpoint.id, -1)}
                >
                  <Icon name='chevron-up' size={13} />
                </button>
                <button
                  type='button'
                  aria-label={`Move RPC endpoint ${index + 1} down`}
                  title={`Move RPC endpoint ${index + 1} down`}
                  disabled={index === endpoints.length - 1}
                  onClick={() => onMove(endpoint.id, 1)}
                >
                  <Icon name='chevron-down' size={13} />
                </button>
              </div>
              {showToggles ? (
                <Toggle
                  checked={endpoint.on}
                  label={`${endpoint.on ? 'Disable' : 'Enable'} RPC endpoint ${index + 1}`}
                  onChange={(enabled) => onToggle(endpoint.id, enabled)}
                />
              ) : null}
              {index > 0 ? (
                <button
                  type='button'
                  className='rpcEndpointRemove'
                  aria-label={`Remove RPC endpoint ${index + 1}`}
                  title={`Remove RPC endpoint ${index + 1}`}
                  onClick={() => removeEndpoint(endpoint.id, index)}
                >
                  <Icon name='remove' size={14} />
                </button>
              ) : (
                <span className='rpcEndpointRemoveSpacer' />
              )}
            </div>
          )
        })}
      </div>
      <div className='rpcEndpointAddRow'>
        <button type='button' disabled={endpoints.length >= 5} onClick={onAdd}>
          <Icon name='add' size={14} />
          <span>Add RPC endpoint</span>
        </button>
        <span aria-live='polite'>{endpoints.length} of 5 RPC endpoints used</span>
      </div>
    </section>
  )
}

export const ChainHeader = ({
  type,
  id,
  icon,
  name,
  isTestnet,
  on,
  primaryColor,
  showExpand,
  showToggle,
  status
}) => {
  const isMainnet = id === 1
  const identity = (
    <>
      <div className='signerIcon'>
        <ChainIdentityMark chainId={id} icon={icon} isTestnet={isTestnet} primaryColor={primaryColor} />
      </div>
      <div className='networkIdentityText'>
        <span className='signerName'>{name}</span>
      </div>
      {showExpand && (
        <span className='networkDetailsChevron' aria-hidden='true'>
          <Icon name='chevron-right' size={16} />
        </span>
      )}
    </>
  )
  const openDetails = () => {
    const chain = { id, type }
    link.send('tray:action', 'navDash', { view: 'chains', data: { selectedChain: chain } })
  }

  return (
    <div className='signerTop'>
      {showExpand ? (
        <button
          type='button'
          aria-label={`${name}, Chain ID ${id}`}
          className='signerDetails networkDetailsTrigger'
          onClick={openDetails}
        >
          {identity}
        </button>
      ) : (
        <div className='signerDetails'>{identity}</div>
      )}
      {status ? <span className={`networkRowStatus networkRowStatus${status}`}>{status}</span> : null}
      <div className='signerMenuItems' title={isMainnet ? `${name} is always enabled` : undefined}>
        {showToggle && (
          <button
            type='button'
            aria-label={isMainnet ? `${name} is always enabled` : `${on ? 'Disable' : 'Enable'} ${name}`}
            title={isMainnet ? `${name} is always enabled` : `${on ? 'Disable' : 'Enable'} ${name}`}
            aria-pressed={on}
            className={on ? 'signerPermissionToggle signerPermissionToggleOn' : 'signerPermissionToggle'}
            disabled={isMainnet}
            onClick={!isMainnet ? () => link.send('tray:action', 'activateNetwork', type, id, !on) : null}
          >
            {isMainnet ? (
              <div className='signerPermissionToggleSwitchLocked'>
                <Icon name='lock' size={10} />
                <div className='signerPermissionToggleSwitch' />
              </div>
            ) : (
              <div className='signerPermissionToggleSwitch' />
            )}
          </button>
        )}
      </div>
    </div>
  )
}
