import { decidePrivacyPayment, updatePrivacyPayment } from '../../../../main/windows/dialog/privacyPayment'
import { transitionNotification as mockNotify } from '../../../../resources/store/notifications'

let mockView
jest.mock('../../../../main/store', () => (path) => mockView[path.split('.')[1]])
jest.mock('../../../../main/store/action', () => ({
  requireStoreAction: () => (type, data, options) => {
    mockView = mockNotify(mockView, type, data, options)
  }
}))

it.each(['confirmed', 'failed'])(
  'queues a %s payout after Back without interrupting another prompt',
  (phase) => {
    const id = `payout-${phase}`
    const event = { senderFrame: {}, sender: {} }
    event.sender.mainFrame = event.senderFrame
    const hash = `0x${'11'.repeat(32)}`
    const receipt = { blockNumber: '0x123', confirmations: 1, gasUsed: '0x5208' }
    mockView = mockNotify(
      {},
      'privacyPoolPayment',
      { quote: { id }, status: { phase: 'submitting' } },
      { id }
    )

    expect(decidePrivacyPayment(event, id, 'dismiss')).toBe(true)
    expect(mockView.notify).toBe('')
    updatePrivacyPayment(id, { phase: 'confirming', hash })
    expect(mockView.notify).toBe('')

    mockView = mockNotify(mockView, 'mainnet', {}, { id: 'other' })
    const status = phase === 'confirmed' ? { phase, hash, receipt } : { phase, error: 'Check payment' }
    updatePrivacyPayment(id, status)
    expect(mockView.notifyId).toBe('other')
    mockView = mockNotify(mockView, '', {}, { expectedId: 'other' })
    expect(mockView.notifyData.status).toEqual({ ...status, hash })
    expect(decidePrivacyPayment(event, id, 'dismiss')).toBe(true)
    updatePrivacyPayment(id, status)
    expect(mockView.notify).toBe('')
  }
)
