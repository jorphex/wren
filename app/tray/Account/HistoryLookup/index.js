import { useEffect, useRef, useState } from 'react'
import link from '../../../../resources/link'
import {
  ACTIVITY_HISTORY_BLOCKS,
  APPROVAL_HISTORY_BLOCKS
} from '../../../../resources/domain/activity/history'

const format = (number) => number.toLocaleString()
const address = /^0x[0-9a-f]{40}$/iu

export default function HistoryLookup({ account, networks, approvals = false, onFound }) {
  const [chain, setChain] = useState('')
  const [token, setToken] = useState('')
  const [endBlock, setEndBlock] = useState('')
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState()
  const [attempt, setAttempt] = useState()
  const scope = useRef(0)
  useEffect(
    () => () => {
      scope.current++
    },
    []
  )

  const available = networks.filter(({ on }) => on)
  const chainId = chain ? Number(chain) : available[0]?.id
  const enabled = available.some(({ id }) => id === chainId)
  const tokenAddress = token.trim()
  const start = endBlock ? Number(endBlock) + 1 : undefined
  const valid =
    enabled &&
    (start === undefined || (/^[0-9]+$/u.test(endBlock) && Number.isSafeInteger(start))) &&
    (!approvals || !tokenAddress || address.test(tokenAddress))
  const blockLimit = approvals && tokenAddress ? APPROVAL_HISTORY_BLOCKS : ACTIVITY_HISTORY_BLOCKS

  async function scan(before) {
    if (!valid || pending) return
    const current = ++scope.current
    setChain(String(chainId))
    setPending(true)
    setResult(undefined)
    setAttempt(before)
    try {
      const request = { account, chainId, ...(before === undefined ? {} : { before }) }
      const response = approvals
        ? await link.invoke('approvals:history', { ...request, ...(tokenAddress && { token: tokenAddress }) })
        : await link.invoke('activity:history', request)
      if (scope.current !== current) return
      setResult(response)
      if (response.status === 'complete' || response.status === 'partial') onFound?.()
    } catch {
      if (scope.current === current) setResult({ status: 'unavailable' })
    } finally {
      if (scope.current === current) setPending(false)
    }
  }

  const pageResult = result?.status === 'complete' || result?.status === 'partial'
  const matchLabel = approvals ? 'approval event' : 'activity match'
  const pluralMatchLabel = approvals ? 'approval events' : 'activity matches'
  const summary = pageResult
    ? `Blocks ${format(result.from)}–${format(result.to)}. ${format(result.matches)} ${result.matches === 1 ? matchLabel : pluralMatchLabel}.`
    : ''
  const showOlder = pageResult && result.from > 0
  const retry = result && result.status !== 'complete'
  const action = retry
    ? 'Retry scan'
    : showOlder
      ? 'Scan older blocks'
      : endBlock
        ? 'Scan blocks'
        : 'Scan recent blocks'
  const next = retry ? (pageResult ? result.to + 1 : attempt) : showOlder ? result.from : start
  const reset = () => setResult(undefined)

  return (
    <details className='accountHistoryLookup'>
      <summary>{approvals ? 'Find older approvals' : 'Find earlier activity'}</summary>
      <p>
        {approvals
          ? 'Search all contracts, or enter one contract to scan farther.'
          : 'Search direct transactions and standard token events. Internal calls require traces.'}
      </p>
      {available.length ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void scan(next)
          }}
        >
          <label>
            <span>Network</span>
            <select
              className='wrenInput wrenInputQuiet'
              disabled={pending}
              value={chainId}
              onChange={(event) => {
                setChain(event.target.value)
                reset()
              }}
            >
              {!enabled ? <option value={chainId}>Network off</option> : null}
              {available.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>End at block (optional)</span>
            <input
              className='wrenInput wrenInputQuiet'
              value={endBlock}
              disabled={pending}
              inputMode='numeric'
              maxLength={16}
              onChange={(event) => {
                setEndBlock(event.target.value)
                reset()
              }}
            />
          </label>
          {approvals ? (
            <label className='accountHistoryContract'>
              <span>Token or NFT contract (optional)</span>
              <input
                className='wrenInput wrenInputQuiet'
                value={token}
                disabled={pending}
                spellCheck={false}
                maxLength={42}
                onChange={(event) => {
                  setToken(event.target.value)
                  reset()
                }}
              />
            </label>
          ) : null}
          <button
            type='submit'
            className='wrenControl wrenControlSecondary wrenControlLarge'
            disabled={pending || !valid}
          >
            {pending ? 'Scanning…' : action}
          </button>
          {showOlder && retry ? (
            <button
              type='button'
              className='wrenControl wrenControlSecondary wrenControlLarge'
              disabled={pending || !valid}
              onClick={() => void scan(result.from)}
            >
              Scan older blocks
            </button>
          ) : null}
        </form>
      ) : (
        <p>Enable a network to scan.</p>
      )}
      <div role='status'>
        {pending ? `Scanning up to ${format(blockLimit)} finalized blocks…` : null}
        {summary}
        {result?.status === 'partial'
          ? ` Partial results. ${result.blocks < result.to - result.from + 1 ? `${format(result.blocks)} blocks checked. ` : ''}Matches found so far are saved.`
          : null}
        {result?.status === 'unavailable'
          ? 'Couldn’t scan history on this network. Check your connection and try again.'
          : null}
        {result?.status === 'busy' ? 'Wren is already scanning this network. Try again shortly.' : null}
        {result?.status === 'cleared'
          ? 'History was cleared during the scan. Start another scan to continue.'
          : null}
      </div>
    </details>
  )
}
