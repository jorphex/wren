import Icon from '../Icon'

export default function RequestApprovalWarning({
  title,
  children,
  context,
  pending,
  error,
  muted,
  onCancel,
  onApprove,
  onToggleWarning
}) {
  return (
    <div className='notifyBoxWrap' onMouseDown={(event) => event.stopPropagation()}>
      <div className='notifyBox'>
        {title}
        {context}
        <div className='notifyBody'>
          {children}
          {error ? (
            <div className='notifyBodyLine' role='alert'>
              Couldn’t approve this request. It’s still pending.
            </div>
          ) : null}
        </div>
        <div className='notifyInput'>
          <button
            type='button'
            className='notifyInputOption notifyInputDeny wrenControl wrenControlSecondary'
            data-dialog-initial-focus
            disabled={pending}
            onClick={onCancel}
          >
            <div className='notifyInputOptionText'>Cancel</div>
          </button>
          <button
            type='button'
            className='notifyInputOption notifyInputProceed wrenControl wrenControlPrimary'
            disabled={pending}
            onClick={onApprove}
          >
            <div className='notifyInputOptionText'>{error ? 'Retry' : 'Approve request'}</div>
          </button>
        </div>
        <button
          type='button'
          aria-pressed={muted}
          className='notifyCheck'
          disabled={pending}
          onClick={onToggleWarning}
        >
          <div className='notifyCheckBox'>{muted ? <Icon name='check' size={16} /> : null}</div>
          <div className='notifyCheckText'>{"Don't show this warning again"}</div>
        </button>
      </div>
    </div>
  )
}
