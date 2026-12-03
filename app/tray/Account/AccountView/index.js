import Icon from '../../../../resources/Components/Icon'

export default function AccountViewFrame({
  back,
  backDisabled,
  backRef,
  children,
  compactTop,
  footerHeight,
  requestMode,
  title,
  titleId
}) {
  const className = [
    'accountView',
    requestMode ? 'accountViewRequest' : '',
    compactTop ? 'accountViewCompact' : ''
  ]
    .filter(Boolean)
    .join(' ')
  const style =
    footerHeight === undefined
      ? undefined
      : { top: '0px', bottom: `var(--wren-measured-footer-height, ${footerHeight}px)` }

  return (
    <div className={className} style={style}>
      <div className='accountViewMenu cardShow'>
        <button
          ref={backRef}
          type='button'
          aria-label='Back'
          title='Back'
          className='accountViewBack wrenControl wrenControlIcon wrenShellNav'
          disabled={backDisabled}
          onClick={back}
        >
          <Icon name='back' size={16} />
        </button>
        <div className='accountViewTitle'>
          <div className='accountViewText' id={titleId}>
            {title}
          </div>
        </div>
      </div>
      <div className='accountViewMain cardShow'>{children}</div>
    </div>
  )
}
