import type { BrowserWindow, IpcMainInvokeEvent, WebContents } from 'electron'

import type { PrivacyPoolChain, PrivacyPoolQuote } from '../../../resources/domain/privacyPools'
import store from '../../store'
import { requireStoreAction } from '../../store/action'
import { reviewDashboardAction } from './dashboardConsent'

type PendingPayment = {
  quote: PrivacyPoolQuote
  tray: WebContents
  finish: (approved: boolean) => void
}

let pending: PendingPayment | undefined

const sendIsOpen = () =>
  store('windows.dash.showing') === true &&
  (store('windows.dash.nav') as Array<{ view: string }>)[0]?.view === 'send'

export function decidePrivacyPayment(event: IpcMainInvokeEvent, quoteId: string, approved: boolean) {
  const review = pending
  if (
    !review ||
    review.quote.id !== quoteId ||
    event.sender !== review.tray ||
    !event.senderFrame ||
    event.senderFrame !== event.sender.mainFrame ||
    store('view.notifyId') !== quoteId
  )
    return false

  review.finish(approved)
  return true
}

export function confirmPrivacyPayment(
  event: IpcMainInvokeEvent,
  parent: BrowserWindow | undefined,
  chainId: PrivacyPoolChain,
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
        notify('', {}, { expectedId: quote.id })
        if (focused && sendIsOpen() && !owner.isDestroyed() && !window.isDestroyed() && window.isFocused())
          owner.focus()
        resolve(accepted)
      }

      pending = { quote, tray, finish }
      owner.once('did-start-loading', cancel)
      owner.once('destroyed', cancel)
      tray.once('did-start-loading', cancel)
      tray.once('destroyed', cancel)
      window.once('hide', cancel)
      signal.addEventListener('abort', cancel, { once: true })
      notify('privacyPoolPayment', { chainId, quote }, { id: quote.id })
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
