import type { BrowserWindow, IpcMainInvokeEvent, WebContents } from 'electron'

import type {
  PrivacyPoolChain,
  PrivacyPoolPaymentProgress,
  PrivacyPoolQuote
} from '../../../resources/domain/privacyPools'
import { originIdForName, WREN_PRIVACY_POOLS_ORIGIN } from '../../../resources/domain/origin'
import { RequestMode } from '../../accounts/types'
import store from '../../store'
import { requireStoreAction } from '../../store/action'
import { reviewDashboardAction } from './dashboardConsent'

type PaymentStatus =
  PrivacyPoolPaymentProgress | { phase: 'submitting' } | { phase: 'failed'; error: string; hash?: string }

type PaymentScope = { chainId: PrivacyPoolChain; account: string }
type PaymentNotification = PaymentScope & { quote: PrivacyPoolQuote; status?: PaymentStatus }

type PendingPayment = {
  quote: PrivacyPoolQuote
  tray: WebContents
  finish: (approved: boolean) => void
}

let pending: PendingPayment | undefined
let backgroundPayment: PaymentNotification | undefined
const poolOrigin = originIdForName(WREN_PRIVACY_POOLS_ORIGIN)
const complete = (status: PaymentStatus | undefined) =>
  status?.phase === 'confirmed' || status?.phase === 'failed'

export function hasPrivacyPoolsWalletReview() {
  const queue = store('view.notifyQueue') as { type: string }[]
  if (queue.some(({ type }) => type === 'privacyPoolPayment')) return true
  const [crumb] = store('windows.panel.nav') as {
    view: string
    data?: { accountId?: string; requestId?: string }
  }[]
  const { accountId, requestId } = crumb?.data ?? {}
  if (crumb?.view !== 'requestView' || !accountId || !requestId) return false
  const request = store('main.accounts', accountId, 'requests', requestId)
  return request?.origin === poolOrigin && request.mode !== RequestMode.Monitor
}

function completedPaymentId() {
  if (store('view.notify') !== 'privacyPoolPayment') return undefined
  const { status } = store('view.notifyData') as PaymentNotification
  if (complete(status)) return store('view.notifyId') as string
  return undefined
}

export function dismissCompletedPrivacyPayment() {
  const id = completedPaymentId()
  if (id) updatePrivacyPayment(id, null)
}

const sendIsOpen = () =>
  store('windows.dash.showing') === true &&
  (store('windows.dash.nav') as Array<{ view: string }>)[0]?.view === 'send'

export function decidePrivacyPayment(
  event: IpcMainInvokeEvent,
  quoteId: string,
  decision: boolean | 'dismiss'
) {
  if (
    !event.senderFrame ||
    event.senderFrame !== event.sender.mainFrame ||
    store('view.notifyId') !== quoteId
  )
    return false

  if (decision === 'dismiss') {
    if (store('view.notify') !== 'privacyPoolPayment') return false
    const payment = store('view.notifyData') as PaymentNotification
    if (!payment.status) return false
    if (!complete(payment.status)) backgroundPayment = payment
    updatePrivacyPayment(quoteId, null)
    return true
  }

  const review = pending
  if (!review || review.quote.id !== quoteId || event.sender !== review.tray) return false
  review.finish(decision)
  return true
}

export function updatePrivacyPayment(quoteId: string, status: PaymentStatus | null) {
  const queue = store('view.notifyQueue') as { id: string; type: string; data: PaymentNotification }[]
  const visible = queue.find(({ id, type }) => id === quoteId && type === 'privacyPoolPayment')?.data
  const review = visible ?? (backgroundPayment?.quote.id === quoteId ? backgroundPayment : undefined)
  if (!review?.status) return
  const notify = requireStoreAction('notify')
  if (!status) {
    if (visible) notify('', {}, { expectedId: quoteId })
    else backgroundPayment = undefined
    return
  }
  if (status.phase === 'failed' && 'hash' in review.status) status = { ...status, hash: review.status.hash }
  const payment = { ...review, status }
  if (visible) {
    notify('privacyPoolPayment', payment, { id: quoteId, replaceId: quoteId })
  } else if (complete(status)) {
    backgroundPayment = undefined
    notify('privacyPoolPayment', payment, { id: quoteId })
  } else {
    backgroundPayment = payment
  }
}

export function confirmPrivacyPayment(
  event: IpcMainInvokeEvent,
  parent: BrowserWindow | undefined,
  scope: PaymentScope,
  quote: PrivacyPoolQuote,
  signal: AbortSignal
) {
  return reviewDashboardAction(event, parent, async (window) => {
    const lifetime = quote.expiresAt - Date.now()
    if (lifetime <= 0 || signal.aborted || !window.isVisible() || !sendIsOpen()) return false
    const owner = event.sender
    const tray = window.webContents
    const notify = requireStoreAction('notify')

    return new Promise<boolean>((resolve) => {
      let watcher: { remove(): void } | undefined
      let focused = false
      const cancel = () => finish(false)
      const timer = setTimeout(cancel, Math.min(lifetime, 2_147_483_647))
      function finish(approved: boolean) {
        if (pending?.quote !== quote) return
        pending = undefined
        const accepted = approved && !signal.aborted && sendIsOpen() && Date.now() < quote.expiresAt
        clearTimeout(timer)
        watcher?.remove()
        owner.off('did-start-loading', cancel)
        owner.off('destroyed', cancel)
        tray.off('did-start-loading', cancel)
        tray.off('destroyed', cancel)
        window.off('hide', cancel)
        signal.removeEventListener('abort', cancel)
        if (accepted) {
          notify(
            'privacyPoolPayment',
            { ...scope, quote, status: { phase: 'submitting' } } satisfies PaymentNotification,
            { id: quote.id, replaceId: quote.id }
          )
        } else {
          notify('', {}, { expectedId: quote.id })
          if (focused && sendIsOpen() && !owner.isDestroyed() && !window.isDestroyed() && window.isFocused())
            owner.focus()
        }
        resolve(accepted)
      }

      pending = { quote, tray, finish }
      owner.once('did-start-loading', cancel)
      owner.once('destroyed', cancel)
      tray.once('did-start-loading', cancel)
      tray.once('destroyed', cancel)
      window.once('hide', cancel)
      signal.addEventListener('abort', cancel, { once: true })
      const replaceId = completedPaymentId()
      notify(
        'privacyPoolPayment',
        { ...scope, quote },
        replaceId ? { id: quote.id, replaceId } : { id: quote.id }
      )
      watcher = store.observer(() => {
        const activeId = store('view.notifyId')
        const queue = store('view.notifyQueue') as Array<{ id: string }>
        if (!sendIsOpen() || !queue.some(({ id }) => id === quote.id)) {
          cancel()
        } else if (!focused && activeId === quote.id) {
          focused = true
          tray.focus()
        }
      }, 'privacy-pools-payment-review')
    })
  })
}
