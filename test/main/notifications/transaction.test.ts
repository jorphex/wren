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
let enabled: boolean

beforeEach(() => {
  jest.setSystemTime(now)
  mockNotifications.length = 0
  activity = []
  accountAvailable = true
  enabled = true
  mocks.supported = true
  mocks.visible.mockReset().mockReturnValue(false)
  mocks.showTray.mockReset()
  mocks.openBlockExplorer.mockReset().mockResolvedValue(undefined)
  mocks.showAccountActivity.mockReset()
  mocks.store.mockImplementation(
    (path) =>
      ({
        'main.activity': activity,
        'main.accounts': accountAvailable ? {} : undefined,
        'main.networks.ethereum': 'Base',
        'main.transactionNotifications': enabled
      })[path]
  )
})

test('a fresh observed wrap opens the exact explorer transaction and omits private wallet details', () => {
  const wrap = entry(1, now - 60_000)
  activity = [wrap]
  expect(notifyObservedActivity(wrap)).toBe(true)
  const [notification] = mockNotifications
  expect(notification?.options).toEqual({ title: 'Wrapped ETH', body: 'Base' })
  expect(mocks.openBlockExplorer).not.toHaveBeenCalled()
  notification?.emit('click')
  expect(mocks.openBlockExplorer).toHaveBeenCalledWith({ id: chainId, type: 'ethereum' }, wrap.observed?.hash)
  expect(mocks.showTray).not.toHaveBeenCalled()
  expect(notifyObservedActivity(wrap)).toBe(false)
})

test('old, future, pruned and unverified incoming events stay quiet', () => {
  const stale = entry(2, now - 60_001)
  const future = entry(3, now + 1)
  const tokenEvent = entry(4)
  tokenEvent.observed!.action = 'token-event'
  activity = [stale, future, tokenEvent]
  for (const row of [...activity, { ...entry(5), id: 'pruned' }])
    expect(notifyObservedActivity(row)).toBe(false)
  expect(mockNotifications).toHaveLength(0)
})

test.each(['unconfigured', 'rejected'])(
  'opens the matching Wren detail when the explorer is %s',
  async (failure) => {
    const wrap = entry(failure === 'unconfigured' ? 6 : 7)
    activity = [wrap]
    if (failure === 'unconfigured') mocks.openBlockExplorer.mockReturnValue(undefined)
    else mocks.openBlockExplorer.mockRejectedValue(new Error('Browser unavailable'))
    expect(notifyObservedActivity(wrap)).toBe(true)
    mockNotifications[0]?.emit('click')
    await Promise.resolve()
    expect(mocks.showAccountActivity).toHaveBeenCalledWith(account, activityId)
    expect(mocks.showTray).toHaveBeenCalledTimes(1)
  }
)

test('uses canonical block time rather than the time a managed transaction was rediscovered', async () => {
  const row = entry(8)
  activity = [row]
  const managed = operation(row)
  expect(await notifyMinedWalletActivity(readBlock(now - 86_400_000), managed, 'confirmed')).toBe(false)
  expect(await notifyMinedWalletActivity(readBlock(now, `0x${'f'.repeat(64)}`), managed, 'confirmed')).toBe(
    false
  )
  expect(await notifyMinedWalletActivity(readBlock(), managed, 'confirmed')).toBe(true)
  expect(mockNotifications[0]?.options).toEqual({ title: 'Transaction confirmed', body: 'Base' })
  mockNotifications[0]?.emit('click')
  expect(mocks.openBlockExplorer).toHaveBeenCalledWith({ id: chainId, type: 'ethereum' }, row.observed?.hash)
  expect(notifyObservedActivity(row)).toBe(false)
  expect(mockNotifications).toHaveLength(1)
})

test('checks freshness again after asynchronous block lookup', async () => {
  const row = entry(9)
  activity = [row]
  const block = await readBlock()()
  const rpc = async () => {
    jest.setSystemTime(now + 60_001)
    return block
  }
  expect(await notifyMinedWalletActivity(rpc, operation(row), 'confirmed')).toBe(false)
})

test('uses the receipt time captured during reconciliation without a second RPC', () => {
  const row = entry(12)
  activity = [row]
  const managed = operation(row)
  const rpc = jest.fn().mockRejectedValue(new Error('temporary rate limit'))
  managed.receipt!.blockTime = now - 60_001
  expect(notifyMinedWalletActivity(rpc, managed, 'confirmed')).toBe(false)
  managed.receipt!.blockTime = now
  expect(notifyMinedWalletActivity(rpc, managed, 'confirmed')).toBe(true)
  expect(rpc).not.toHaveBeenCalled()
  expect(mockNotifications).toHaveLength(1)
})

test('pending alerts open Wren and honor visibility, platform support and preferences', () => {
  const row = { ...entry(10), outcome: 'submitted' as const }
  activity = [row]
  const pending = operation(row, 'submitted')
  mocks.supported = false
  expect(notifyPendingWalletActivity(pending, 'long-pending')).toBe(false)
  mocks.supported = true
  enabled = false
  expect(notifyPendingWalletActivity(pending, 'long-pending')).toBe(false)
  enabled = true
  mocks.visible.mockReturnValueOnce(true)
  expect(notifyPendingWalletActivity(pending, 'long-pending')).toBe(false)
  expect(notifyPendingWalletActivity(pending, 'long-pending')).toBe(true)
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
