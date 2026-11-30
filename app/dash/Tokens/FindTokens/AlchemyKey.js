import { useEffect, useRef, useState } from 'react'
import link from '../../../../resources/link'

export default function AlchemyKey({ manage = false, children }) {
  const input = useRef(null)
  const mounted = useRef(false)
  const [status, setStatus] = useState(null)
  const [valid, setValid] = useState(false)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    mounted.current = true
    link.invoke('tokens:alchemyKeyStatus').then(
      (result) => mounted.current && setStatus(result),
      () => mounted.current && setStatus({ success: false })
    )
    return () => {
      mounted.current = false
    }
  }, [])

  async function change(remove) {
    if (pending || (!remove && !valid)) return
    const key = remove ? undefined : input.current.value.trim()
    if (input.current) input.current.value = ''
    setValid(false)
    setPending(true)
    setMessage('')
    try {
      const result = remove
        ? await link.invoke('tokens:removeAlchemyKey')
        : await link.invoke('tokens:saveAlchemyKey', key)
      if (!mounted.current) return
      if (result?.error === 'keychain-unavailable') {
        setMessage('Restart Wren and allow Keychain access.')
        return
      }
      if (!result?.success) throw new Error('key change failed')
      setStatus(result)
      setMessage(remove ? 'Alchemy key removed.' : 'Alchemy key saved.')
    } catch {
      if (mounted.current) setMessage(remove ? 'Couldn’t remove the key.' : 'Couldn’t save the key.')
    } finally {
      if (mounted.current) setPending(false)
    }
  }

  if (!status) return <p role='status'>Checking secure storage…</p>
  if (!manage && status.configured && status.available) return children

  return (
    <div className='alchemyCredential'>
      {manage ? (
        <p>{status.configured ? 'Alchemy API key saved.' : 'Add an Alchemy API key for Find tokens.'}</p>
      ) : (
        <p>Requires an Alchemy API key.</p>
      )}
      {!status.success || !status.available ? (
        <p role='status'>
          {status.configured ? 'Saved Alchemy key is unavailable.' : 'Secure storage unavailable.'}
        </p>
      ) : null}
      {status.available || (manage && status.configured) ? (
        <form
          className='alchemyCredentialActions'
          onSubmit={(event) => {
            event.preventDefault()
            void change(false)
          }}
        >
          {status.available ? (
            <>
              <input
                ref={input}
                className='wrenInput'
                type='password'
                aria-label={status.configured ? 'New Alchemy API key' : 'Alchemy API key'}
                autoComplete='off'
                spellCheck={false}
                maxLength={128}
                disabled={pending}
                placeholder={status.configured ? 'New key' : 'API key'}
                onInput={({ currentTarget }) =>
                  setValid(/^[A-Za-z0-9_-]{16,128}$/u.test(currentTarget.value.trim()))
                }
              />
              <button type='submit' className='wrenControl wrenControlSecondary' disabled={!valid || pending}>
                {status.configured ? 'Replace key' : 'Save key'}
              </button>
            </>
          ) : null}
          {manage && status.configured ? (
            <button
              type='button'
              className='wrenControl wrenControlGhost wrenCommandLabel'
              disabled={pending}
              onClick={() => void change(true)}
            >
              Remove key
            </button>
          ) : null}
        </form>
      ) : null}
      {message && <p role='status'>{message}</p>}
    </div>
  )
}
