import type { ActivityEntry } from '../store/state/types/activity'
import type { OperationLifecycle } from '../store/state/types/operationLifecycle'
import type { OperationLifecycleLedger } from './ledger'
import { requireStoreAction } from '../store/action'
import { notifyPendingWalletActivity, type MinedOutcome } from '../notifications/transaction'
import { ACTIVITY_ALERT_MAX_AGE_MS } from '../../resources/domain/activity/notifications'

export const LONG_PENDING_NOTIFICATION_MS = 5 * 60 * 1000

const terminalStates = new Set<OperationLifecycle['state']>([
  'confirmed',
  'failed',
  'replaced',
  'stopped',
  'clearance-unverified',
  'verified-clearance'
])

const activityEntry = (operation: OperationLifecycle): ActivityEntry => ({
  id: operation.id,
  account: operation.account,
  origin: operation.origin,
  type: operation.kind,
  outcome: operation.state,
  ...(operation.state === 'submitted' && operation.broadcast
    ? { broadcastPhase: operation.broadcast.phase }
    : {}),
  createdAt: operation.createdAt,
  completedAt: operation.updatedAt,
  chainId: operation.chainId
})

const terminalNotification = (state: OperationLifecycle['state']): MinedOutcome | undefined => {
  if (state === 'confirmed' || state === 'verified-clearance') return 'confirmed'
  if (state === 'failed') return 'failed'
  if (state === 'replaced') return 'replaced'
  return undefined
}

export class OperationLifecycleProjection {
  private readonly pendingEvidence = new Set<string>()
  private readonly pendingTerminal = new Set<string>()

  constructor(
    private readonly ledger: OperationLifecycleLedger,
    private readonly recordReference: (operation: OperationLifecycle) => void = () => {},
    private readonly activityClearedAt: () => number = () => 0,
    private readonly notifyMined: (
      operation: OperationLifecycle,
      outcome: MinedOutcome
    ) => void | boolean | Promise<boolean> = () => {}
  ) {}

  private visibleAfterClear(operation: OperationLifecycle) {
    const clearedAt = this.activityClearedAt()
    return (
      operation.visibleInActivity &&
      (clearedAt <= 0 || operation.createdAt >= clearedAt || operation.updatedAt > clearedAt)
    )
  }

  private record(operation: OperationLifecycle) {
    if (this.visibleAfterClear(operation)) {
      requireStoreAction('recordActivity')(activityEntry(operation))
      this.recordReference(operation)
    }
  }

  private finishTerminal(operation: OperationLifecycle, now: number) {
    const current = this.ledger.listStored().find(({ id }) => id === operation.id)
    if (
      current?.state !== operation.state ||
      current.updatedAt !== operation.updatedAt ||
      current.receipt?.blockHash !== operation.receipt?.blockHash ||
      current.replacement?.operationId !== operation.replacement?.operationId ||
      current.notification.terminalHandledAt !== undefined
    )
      return
    this.ledger.put(
      {
        ...current,
        notification: { ...current.notification, terminalHandledAt: Math.min(now, current.expiresAt) }
      },
      -1
    )
  }

  project(
    operationId: string,
    now = Date.now(),
    recordObservation = true,
    reconciliationPendingEvidence?: boolean
  ) {
    if (reconciliationPendingEvidence === true) this.pendingEvidence.add(operationId)
    else if (reconciliationPendingEvidence === false) this.pendingEvidence.delete(operationId)

    const operation = this.ledger.listStored().find(({ id }) => id === operationId)
    if (!operation) {
      this.pendingEvidence.delete(operationId)
      return
    }
    if (!['submitted', 'confirming', 'reorged'].includes(operation.state)) {
      this.pendingEvidence.delete(operation.id)
    }
    if (operation.expiresAt <= now && ['submitted', 'confirming', 'reorged'].includes(operation.state)) {
      return
    }

    const notification = { ...operation.notification }
    const unhandledTerminal =
      terminalStates.has(operation.state) && notification.terminalHandledAt === undefined
    const pendingDue =
      this.visibleAfterClear(operation) &&
      ['submitted', 'confirming', 'reorged'].includes(operation.state) &&
      this.pendingEvidence.has(operation.id) &&
      notification.longPendingShownAt === undefined &&
      now - operation.createdAt >= LONG_PENDING_NOTIFICATION_MS

    if (recordObservation || unhandledTerminal || pendingDue) this.record(operation)

    if (pendingDue) {
      const outcome =
        operation.broadcast?.phase === 'broadcasting' ? 'long-pending-broadcasting' : 'long-pending'
      const delivered = notifyPendingWalletActivity(operation, outcome)
      if (delivered) notification.longPendingShownAt = Math.min(now, operation.expiresAt)
    }

    if (unhandledTerminal && !this.pendingTerminal.has(operation.id)) {
      const outcome = this.visibleAfterClear(operation) ? terminalNotification(operation.state) : undefined
      // Without a receipt timestamp, first observation is an upper bound for retrying.
      const delivery =
        outcome && now - operation.updatedAt <= ACTIVITY_ALERT_MAX_AGE_MS
          ? this.notifyMined(operation, outcome)
          : undefined
      if (delivery instanceof Promise) {
        this.pendingTerminal.add(operation.id)
        void delivery
          .then(() => this.finishTerminal(operation, Date.now()))
          .catch(() => {
            // Leave the operation eligible for another projection after a temporary lookup error.
          })
          .finally(() => this.pendingTerminal.delete(operation.id))
      } else {
        notification.terminalHandledAt = Math.min(now, operation.expiresAt)
      }
    }

    if (
      notification.terminalHandledAt !== operation.notification.terminalHandledAt ||
      notification.longPendingShownAt !== operation.notification.longPendingShownAt
    ) {
      this.ledger.put({ ...operation, notification }, -1)
    }

    const current = this.ledger.listStored().find(({ id }) => id === operation.id)
    if (
      current &&
      terminalStates.has(current.state) &&
      current.notification.terminalHandledAt !== undefined &&
      current.expiresAt <= now
    ) {
      this.ledger.remove(current.id, -1)
      this.pendingEvidence.delete(current.id)
    }
  }

  projectAll(now = Date.now()) {
    this.ledger.listStored().forEach(({ id }) => this.project(id, now, false))
  }

  restoreBroadcastReservations(now = Date.now()) {
    this.ledger
      .listStored()
      .filter(({ broadcast, state }) => state === 'submitted' && broadcast?.phase === 'broadcasting')
      .forEach(({ id }) => this.project(id, now, true))
  }
}
