import type { EventEmitter } from 'node:events'
import {
  notifyMinedWalletActivity,
  notifyPendingWalletActivity
} from '../../../main/notifications/transaction'
import { notifyObservedActivity } from '../../../main/notifications/accountActivity'
import type { ActivityEntry } from '../../../main/store/state/types/activity'
import { OperationLifecycleLedger } from '../../../main/operationLifecycle/ledger'
import { OperationLifecycleProjection } from '../../../main/operationLifecycle/projection'
import type { OperationLifecycle } from '../../../main/store/state/types/operationLifecycle'

const mockNotifications: Array<EventEmitter & { options: { title: string; body: string }; show: jest.Mock }> =
  []
const mocks = {
  supported: true,
  store: jest.fn(),
  visible: jest.fn(),
  showTray: jest.fn(),
  openBlockExplorer: jest.fn(),
  showAccountActivity: jest.fn()
}

jest.mock('electron', () => {
  const EventEmitterClass = jest.requireActual<typeof import('node:events')>('node:events').EventEmitter
  return {
    Notification: class extends EventEmitterClass {
      static isSupported() {
        return mocks.supported
      }
      show = jest.fn()
      close = jest.fn(() => this.emit('close'))
      options: { title: string; body: string }
      constructor(options: { title: string; body: string }) {
        super()
        this.options = options
        mockNotifications.push(this)
      }
    }
  }
})
jest.mock('../../../main/store', () => ({
  __esModule: true,
  default: (...args: unknown[]) => mocks.store(...args)
}))
jest.mock('../../../main/windows', () => ({
  __esModule: true,
  default: { isAnyWrenVisible: () => mocks.visible(), showTray: () => mocks.showTray() }
}))
jest.mock('../../../main/windows/explorer', () => ({
  openBlockExplorer: (...args: unknown[]) => mocks.openBlockExplorer(...args)
}))
jest.mock('../../../main/store/action', () => ({
  requireStoreAction: () => mocks.showAccountActivity
}))

const activityId = '00000000-0000-4000-8000-000000000001'
const account = `0x${'a'.repeat(40)}`
const chainId = 8453
const now = 1_700_000_000_000
const blockHash = `0x${'b'.repeat(64)}`
const entry = (n = 1, blockTime = now): ActivityEntry => ({
  id: activityId,
  account,
  chainId,
  origin: 'wren:external',
  type: 'transaction',
  outcome: 'confirmed',
  createdAt: blockTime,
  completedAt: blockTime,
  observed: {
    hash: `0x${n.toString(16).padStart(64, '0')}`,
    source: 'external',
    action: 'wrap',
    from: account,
    blockHash,
    blockNumber: 1
  }
})
const operation = (
  activity: ActivityEntry,
  state: OperationLifecycle['state'] = 'confirmed'
): OperationLifecycle => ({
  id: activity.id,
  account,
  chainId,
  state,
  kind: 'transaction',
  origin: 'app.example',
  createdAt: now - 30_000,
  updatedAt: now,
  expiresAt: now + 60_000,
  visibleInActivity: true,
  notification: {},
  transaction: { hash: activity.observed!.hash, nonce: '0x1' },
  receipt: { transactionHash: activity.observed!.hash, blockHash, blockNumber: '0x1', status: '0x1' }
})
const readBlock = (time = now, hash = blockHash) =>
  jest.fn(async () => ({ number: '0x1', hash, timestamp: `0x${(time / 1000).toString(16)}` }))
let activity: ActivityEntry[]
let accountAvailable: boolean
let accountName: string | undefined
let accountSignerType: string | undefined
let enabled: boolean

beforeEach(() => {
  jest.setSystemTime(now)
  mockNotifications.length = 0
  activity = []
  accountAvailable = true
  accountName = 'Main Account'
  accountSignerType = 'ledger'
  enabled = true
  mocks.supported = true
  mocks.visible.mockReset().mockReturnValue(false)
  mocks.showTray.mockReset()
  mocks.openBlockExplorer.mockReset().mockResolvedValue(undefined)
  mocks.showAccountActivity.mockReset()
  mocks.store.mockImplementation((path, _key, field) => {
    if (path === 'main.activity') return activity
    if (path === 'main.accounts') {
      if (!accountAvailable) return undefined
      return field === 'name' ? accountName : { name: accountName, lastSignerType: accountSignerType }
    }
    if (path === 'main.networks.ethereum') return 'Base'
    if (path === 'main.transactionNotifications') return enabled
    return undefined
  })
})

test('a fresh observed wrap opens Wren activity detail with account, network, and short hash', () => {
  const wrap = entry(1, now - 120_000)
  activity = [wrap]
  expect(notifyObservedActivity(wrap)).toBe(true)
  const [notification] = mockNotifications
  expect(notification?.options).toEqual({
    title: 'Wrapped ETH on Base',
    body: 'Main Account (outside Wren)\n0x0000…0001'
  })
  expect(notification?.options.title).not.toContain('·')
  expect(notification?.options.body).not.toContain('·')
  notification?.emit('click')
  expect(mocks.openBlockExplorer).not.toHaveBeenCalled()
  expect(mocks.showAccountActivity).toHaveBeenCalledWith(account, activityId)
  expect(mocks.showTray).toHaveBeenCalledTimes(1)
  expect(notifyObservedActivity(wrap)).toBe(false)
})

test('old, future, pruned and unverified incoming events stay quiet', () => {
  const stale = entry(2, now - 120_001)
  const future = entry(3, now + 1)
  const tokenEvent = entry(4)
  tokenEvent.observed!.action = 'token-event'
  activity = [stale, future, tokenEvent]
  for (const row of [...activity, { ...entry(5), id: 'pruned' }])
    expect(notifyObservedActivity(row)).toBe(false)
  expect(mockNotifications).toHaveLength(0)
})

test('external outgoing activity tags outside Wren and falls back to a short address when unnamed', () => {
  accountName = undefined
  const sentOutside = entry(6)
  sentOutside.observed!.action = 'sent'
  sentOutside.observed!.source = 'external'
  const approveOutside = entry(7)
  approveOutside.observed!.action = 'approve'
  approveOutside.observed!.source = 'external'
  const received = entry(16)
  received.observed!.action = 'received'
  received.observed!.source = 'external'
  activity = [sentOutside, approveOutside, received]
  expect(notifyObservedActivity(sentOutside)).toBe(true)
  expect(mockNotifications[0]?.options).toEqual({
    title: 'Sent assets on Base',
    body: '0xaaaa…aaaa (outside Wren)\n0x0000…0006'
  })
  expect(notifyObservedActivity(approveOutside)).toBe(true)
  expect(mockNotifications[1]?.options).toEqual({
    title: 'Approve on Base',
    body: '0xaaaa…aaaa (outside Wren)\n0x0000…0007'
  })
  expect(notifyObservedActivity(received)).toBe(true)
  expect(mockNotifications[2]?.options).toEqual({
    title: 'Received assets on Base',
    body: '0xaaaa…aaaa\n0x0000…0010'
  })
  for (const notification of mockNotifications) {
    expect(notification.options.title).not.toContain('·')
    expect(notification.options.body).not.toContain('·')
  }
})

test('watch-only accounts are tagged and distinguish incoming tokens from native assets', () => {
  accountName = 'Treasury'
  accountSignerType = 'address'
  const watchSend = entry(13)
  watchSend.observed!.action = 'sent'
  watchSend.observed!.source = 'external'
  const tokenReceive = entry(14)
  tokenReceive.observed!.action = 'received-token'
  const ethReceive = entry(15)
  ethReceive.observed!.action = 'received'
  activity = [watchSend, tokenReceive, ethReceive]

  expect(notifyObservedActivity(watchSend)).toBe(true)
  expect(mockNotifications[0]?.options).toEqual({
    title: 'Sent assets on Base',
    body: 'Treasury (watch-only)\n0x0000…000d'
  })

  expect(notifyObservedActivity(tokenReceive)).toBe(true)
  expect(mockNotifications[1]?.options).toEqual({
    title: 'Received tokens on Base',
    body: 'Treasury (watch-only)\n0x0000…000e'
  })

  expect(notifyObservedActivity(ethReceive)).toBe(true)
  expect(mockNotifications[2]?.options).toEqual({
    title: 'Received assets on Base',
    body: 'Treasury (watch-only)\n0x0000…000f'
  })
})

test('uses canonical block time rather than the time a managed transaction was rediscovered', async () => {
  const row = entry(8)
  activity = [row]
  const managed = operation(row)
  expect(await notifyMinedWalletActivity(readBlock(now - 86_400_000), managed, 'confirmed')).toBe(false)
  expect(await notifyMinedWalletActivity(readBlock(now, `0x${'f'.repeat(64)}`), managed, 'confirmed')).toBe(
    false
  )
  expect(await notifyMinedWalletActivity(readBlock(), managed, 'confirmed')).toBe(true)
  expect(mockNotifications[0]?.options).toEqual({
    title: 'Transaction confirmed on Base',
    body: 'Main Account via app.example\n0x0000…0008'
  })
  mockNotifications[0]?.emit('click')
  expect(mocks.openBlockExplorer).not.toHaveBeenCalled()
  expect(mocks.showAccountActivity).toHaveBeenCalledWith(account, activityId)
  expect(mocks.showTray).toHaveBeenCalledTimes(1)
  expect(notifyObservedActivity(row)).toBe(false)
  expect(mockNotifications).toHaveLength(1)
})

test('checks freshness again after asynchronous block lookup', async () => {
  const row = entry(9)
  activity = [row]
  const block = await readBlock()()
  const rpc = async () => {
    jest.setSystemTime(now + 120_001)
    return block
  }
  expect(await notifyMinedWalletActivity(rpc, operation(row), 'confirmed')).toBe(false)
})

test('uses the receipt time captured during reconciliation without a second RPC', () => {
  const row = entry(12)
  activity = [row]
  const managed = operation(row)
  const rpc = jest.fn().mockRejectedValue(new Error('temporary rate limit'))
  managed.receipt!.blockTime = now - 120_001
  expect(notifyMinedWalletActivity(rpc, managed, 'confirmed')).toBe(false)
  managed.receipt!.blockTime = now
  expect(notifyMinedWalletActivity(rpc, managed, 'confirmed')).toBe(true)
  expect(rpc).not.toHaveBeenCalled()
  expect(mockNotifications).toHaveLength(1)
})

test('pending alerts use calm contextual copy with elapsed time, open Wren, and honor visibility, platform support and preferences', () => {
  const row = { ...entry(10), outcome: 'submitted' as const }
  activity = [row]
  const pending = { ...operation(row, 'submitted'), createdAt: now - 5 * 60_000 }
  mocks.supported = false
  expect(notifyPendingWalletActivity(pending, 'long-pending')).toBe(false)
  mocks.supported = true
  enabled = false
  expect(notifyPendingWalletActivity(pending, 'long-pending')).toBe(false)
  enabled = true
  mocks.visible.mockReturnValueOnce(true)
  expect(notifyPendingWalletActivity(pending, 'long-pending')).toBe(false)
  expect(notifyPendingWalletActivity(pending, 'long-pending')).toBe(true)
  expect(mockNotifications[0]?.options).toEqual({
    title: 'Transaction still pending on Base',
    body: 'Main Account via app.example\nSubmitted 5m ago. Waiting for confirmation.'
  })
  expect(notifyPendingWalletActivity(pending, 'long-pending-broadcasting')).toBe(true)
  expect(mockNotifications[1]?.options).toEqual({
    title: 'Checking transaction status on Base',
    body: 'Main Account via app.example\nSubmitted 5m ago. Checking network status.'
  })
  for (const notification of mockNotifications) {
    expect(notification.options.title).not.toContain('·')
    expect(notification.options.body).not.toContain('·')
  }
  mockNotifications[0]?.emit('click')
  expect(mocks.openBlockExplorer).not.toHaveBeenCalled()
  expect(mocks.showAccountActivity).toHaveBeenCalledWith(account, activityId)
})
it('retries a fresh legacy receipt after a temporary lookup failure', async () => {
  const row = entry(11)
  activity = [row]
  const current = operation(row)
  let persisted = { [current.id]: current }
  const ledger = new OperationLifecycleLedger({
    load: () => persisted,
    save: (next) => {
      persisted = next
    }
  })
  const goodBlock = await readBlock()()
  const rpc = jest.fn().mockRejectedValueOnce(new Error('temporary rate limit')).mockResolvedValue(goodBlock)
  const projection = new OperationLifecycleProjection(
    ledger,
    () => {},
    () => 0,
    (operation, outcome) => {
      return notifyMinedWalletActivity(rpc, operation, outcome)
    }
  )
  projection.project(current.id, now)
  projection.projectAll(now)
  expect(rpc).toHaveBeenCalledTimes(1)
  await jest.advanceTimersByTimeAsync(0)
  expect(ledger.listStored()[0].notification.terminalHandledAt).toBeUndefined()
  jest.setSystemTime(now + 15_000)
  projection.projectAll(now + 15_000)
  await jest.advanceTimersByTimeAsync(0)
  expect(rpc).toHaveBeenCalledTimes(2)
  expect(mockNotifications).toHaveLength(1)
  expect(ledger.listStored()[0].notification.terminalHandledAt).toBe(now + 15_000)
})
