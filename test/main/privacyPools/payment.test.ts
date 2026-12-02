import { privacyPoolsAction, privacyPoolsView } from '../../../main/privacyPools'
import { createRelayJournal, type RelayReservation } from '../../../main/privacyPools/journal'
import { createPoolOperations } from '../../../main/privacyPools/operations'
import { createPoolSession } from '../../../main/privacyPools/session'
import type { PrivacyPoolAction, PrivacyPoolQuote } from '../../../resources/domain/privacyPools'

jest.mock('@0xbow/privacy-pools-v2-sdk', () => ({
  CircuitArtifactLoadFailed: class extends Error {},
  FeeCommitmentExpired: class extends Error {},
  noteTimestamp: () => null
}))
jest.mock('electron', () => ({ app: { getPath: () => '/unused-test-profile' } }))
jest.mock('../../../main/accounts', () => {
  const signer = { type: 'ring', status: 'ok' }
  const account = { id: `0x${'11'.repeat(20)}`, getSigner: () => signer }
  return { current: () => account }
})
jest.mock('../../../main/chains', () => ({
  connections: { ethereum: { 1: { active: { connected: true } } } }
}))
jest.mock('../../../main/provider', () => ({
  signTypedData: (_payload, _version, _chain, respond) => respond({ result: '0x12' })
}))
jest.mock('../../../main/store', () => Object.assign(() => ({ on: true }), { observer: () => {} }))
jest.mock('../../../main/externalServices', () => ({
  externalAllowed: () => true,
  externalRequestSignal: () => new AbortController().signal
}))
jest.mock('../../../main/privacyPools/journal', () => ({ createRelayJournal: jest.fn() }))
jest.mock('../../../main/privacyPools/operations', () => ({
  createPoolOperations: jest.fn(),
  displayAmount: () => '0',
  hex32: (value: string) => value,
  PoolActionError: class extends Error {}
}))
jest.mock('../../../main/privacyPools/session', () => ({ createPoolSession: jest.fn() }))

it('reserves the reviewed input before submission and preserves its retry after a decline', async () => {
  const account = `0x${'11'.repeat(20)}`
  const recipient = `0x${'22'.repeat(20)}`
  const scope = { account, chainId: 1 } as const
  const draft = { asset: 'ETH', purpose: 'send', amount: '0.01', recipient } as const
  const expiresAt = Date.now() + 60_000
  const reservation: RelayReservation = {
    ...draft,
    expiresAt,
    receive: '10000000000000000',
    fee: '1000000000000000',
    commitment: `0x${'33'.repeat(32)}`,
    nullifier: `0x${'44'.repeat(32)}`
  }
  let stored: RelayReservation | null = null
  const write = jest.fn(async (entry: RelayReservation) => {
    stored = entry
  })
  const clear = jest.fn(async () => {
    stored = null
  })
  jest
    .mocked(createRelayJournal)
    .mockReturnValue({ read: async () => stored, write, clear, close: jest.fn() })

  let beforeRelay: (() => Promise<void>) | undefined
  jest.mocked(createPoolSession).mockImplementation(async (options) => {
    beforeRelay = options.beforeRelay
    return { keys: { viewingPrivateKey: '0x12' } } as Awaited<ReturnType<typeof createPoolSession>>
  })
  const relay = jest.fn(async () => {
    await beforeRelay?.()
    expect(stored).toMatchObject(draft)
    throw new Error('Timed out awaiting relay')
  })
  const spent = jest.fn(async () => false)
  const preparePayment = jest.fn(async (_intent, _notes, id: string, _previous?: RelayReservation) => {
    const nextExpiry = Date.now() + 60_000
    const view: PrivacyPoolQuote = {
      id,
      ...draft,
      receiveAmount: '0.01',
      fee: '0.001',
      total: '0.011',
      legacyNativeEth: true,
      expiresAt: nextExpiry,
      publicLinkRisk: false
    }
    return { view, reservation: { ...reservation, expiresAt: nextExpiry } }
  })
  jest.mocked(createPoolOperations).mockReturnValue({
    sync: async () => [],
    recoverable: () => false,
    recoveryValues: async () => [],
    poolStatistics: async () => [],
    sharesBalance: async () => 0n,
    spent,
    preparePayment,
    relay,
    confirmed: async () => undefined
  } as unknown as ReturnType<typeof createPoolOperations>)
  const approve = jest.fn(async () => true)
  const run = (action: PrivacyPoolAction) => privacyPoolsAction(action, approve)
  const quoteId = (result: Awaited<ReturnType<typeof run>>) => {
    if (!result.success || !result.quote) throw new Error('Expected a payment quote')
    return result.quote.id
  }

  try {
    expect(await run({ ...scope, action: 'open' })).toMatchObject({ success: true })
    const id = quoteId(await run({ ...scope, action: 'quote', ...draft }))
    let confirm!: (accepted: boolean) => void
    approve.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          confirm = resolve
        })
    )
    const first = run({ ...scope, action: 'confirm', quoteId: id })
    expect(await run({ ...scope, action: 'confirm', quoteId: id })).toMatchObject({ success: false })
    expect(relay).not.toHaveBeenCalled()
    confirm(true)
    expect(await first).toMatchObject({
      success: false,
      error: expect.stringMatching(/may have been submitted/)
    })
    expect(write).toHaveBeenCalledTimes(1)
    expect(await run({ ...scope, action: 'quote', ...draft })).toMatchObject({ success: false })
    expect(await run({ ...scope, action: 'refresh' })).toMatchObject({ view: { relay: 'checking' } })

    jest.setSystemTime(expiresAt + 1)
    expect(await run({ ...scope, action: 'refresh' })).toMatchObject({ view: { relay: 'retry' } })
    const retry = quoteId(await run({ ...scope, action: 'retry' }))
    expect(preparePayment.mock.lastCall?.[3]).toMatchObject(reservation)
    approve.mockResolvedValueOnce(false)
    expect(await run({ ...scope, action: 'confirm', quoteId: retry })).toEqual({
      success: false,
      error: 'Payment canceled.',
      canceled: true
    })
    expect(privacyPoolsView(scope).relay).toBe('retry')
    expect(relay).toHaveBeenCalledTimes(1)

    spent.mockResolvedValue(true)
    expect(await run({ ...scope, action: 'refresh' })).toMatchObject({ view: { relay: 'settled' } })
    expect(clear).toHaveBeenCalledTimes(1)

    const review = quoteId(await run({ ...scope, action: 'quote', ...draft }))
    approve.mockImplementationOnce(async () => {
      jest.setSystemTime(Date.now() + 60_001)
      return true
    })
    expect(await run({ ...scope, action: 'confirm', quoteId: review })).toMatchObject({
      success: false,
      error: expect.stringMatching(/quote expired/)
    })
    expect(relay).toHaveBeenCalledTimes(1)

    const stale = quoteId(await run({ ...scope, action: 'quote', ...draft }))
    jest.setSystemTime(Date.now() + 60_001)
    expect(await run({ ...scope, action: 'confirm', quoteId: stale })).toMatchObject({
      success: false,
      error: expect.stringMatching(/quote expired/)
    })
    expect(relay).toHaveBeenCalledTimes(1)
  } finally {
    await run({ ...scope, action: 'lock' })
  }
})

it('allows recovery and redemption with an unreadable journal and blocks private payments', async () => {
  const scope = { account: `0x${'11'.repeat(20)}`, chainId: 1 } as const
  const note = {
    commitment: `0x${'33'.repeat(32)}`,
    status: 'ACTIVE',
    value: '1000',
    createdAtBlock: '0x2',
    tokenId: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
  }
  const txHash = `0x${'44'.repeat(32)}`
  const journal = {
    read: jest.fn().mockRejectedValue(new Error('Invalid journal')),
    write: jest.fn(),
    clear: jest.fn(),
    close: jest.fn()
  }
  jest.mocked(createRelayJournal).mockReturnValue(journal)
  jest.mocked(createPoolSession).mockResolvedValue({
    keys: { viewingPrivateKey: '0x12' }
  } as Awaited<ReturnType<typeof createPoolSession>>)
  const recover = jest.fn(async () => txHash)
  const redeem = jest.fn(async () => txHash)
  const preparePayment = jest.fn()
  const relay = jest.fn()
  const shield = jest.fn()
  jest.mocked(createPoolOperations).mockReturnValue({
    sync: async () => [note],
    assetFor: () => 'ETH',
    recoverable: () => true,
    recoveryValues: async () => [{ note, value: 1000n }],
    poolStatistics: async () => [],
    sharesBalance: async () => 0n,
    recover,
    redeem,
    preparePayment,
    relay,
    shield
  } as unknown as ReturnType<typeof createPoolOperations>)
  const run = (action: PrivacyPoolAction) => privacyPoolsAction(action, async () => true)
  try {
    const open = await run({ ...scope, action: 'open' })
    if (!open.success) throw new Error(open.error)
    expect(open.view).toMatchObject({ unlocked: true, synced: true, relay: 'unreadable' })
    expect(open.view.recoverable[0]).toMatchObject({ createdAt: null, reference: '33333333' })
    const blocked = { success: false, error: 'Wren could not read the previous payment record' }
    expect(await run({ ...scope, action: 'retry' })).toEqual(blocked)
    expect(
      await run({
        ...scope,
        action: 'quote',
        asset: 'ETH',
        purpose: 'send',
        amount: '1',
        recipient: scope.account
      })
    ).toEqual(blocked)
    expect(
      await run({ ...scope, action: 'confirm', quoteId: '8f6ef059-1910-4d08-af88-b9cf4415b1e7' })
    ).toEqual(blocked)
    expect(await run({ ...scope, action: 'shield', asset: 'ETH', amount: '1' })).toEqual(blocked)
    expect(await run({ ...scope, action: 'recover', noteId: open.view.recoverable[0].id })).toMatchObject({
      success: true,
      hash: txHash
    })
    expect(await run({ ...scope, action: 'redeem', asset: 'ETH', mode: 'underlying' })).toMatchObject({
      success: true,
      hash: txHash
    })
    expect(recover).toHaveBeenCalledWith(note)
    expect(redeem).toHaveBeenCalledWith('ETH', 'underlying')
    for (const disabled of [preparePayment, relay, shield, journal.write, journal.clear]) {
      expect(disabled).not.toHaveBeenCalled()
    }
    expect(journal.close).toHaveBeenCalledTimes(1)
  } finally {
    await run({ ...scope, action: 'lock' })
  }
})
