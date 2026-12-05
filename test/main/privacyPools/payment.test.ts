import { ZeroHash } from 'ethers'
import { privacyPoolsAction, privacyPoolsView } from '../../../main/privacyPools'
import { nativeAsset, yieldRoutes } from '../../../main/privacyPools/deployments'
import { createRelayJournal, type RelayReservation } from '../../../main/privacyPools/journal'
import { createPoolOperations, type PoolOperations } from '../../../main/privacyPools/operations'
import { createPoolSession } from '../../../main/privacyPools/session'
import { privacyPoolFinalityUnavailable } from '../../../resources/domain/privacyPoolMessages'
import type { PrivacyPoolAction, PrivacyPoolQuote } from '../../../resources/domain/privacyPools'

jest.mock('node:timers/promises', () => ({
  setTimeout: (milliseconds: number, value: unknown) =>
    new Promise((resolve) => setTimeout(() => resolve(value), milliseconds))
}))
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
jest.mock('../../../main/store', () =>
  Object.assign((key) => (key === 'main.networks.ethereum' ? { on: true } : undefined), {
    observer: () => {},
    initOrigin: () => {}
  })
)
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

it('keeps the reviewed input reserved through a timeout, decline and reorg until finality', async () => {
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
  let recordHash: ((hash: `0x${string}`) => Promise<void>) | undefined
  jest.mocked(createPoolSession).mockImplementation(async (options) => {
    beforeRelay = options.beforeRelay
    recordHash = options.recordHash
    return { keys: { viewingPrivateKey: '0x12' } } as Awaited<ReturnType<typeof createPoolSession>>
  })
  const relay = jest.fn(async (): ReturnType<PoolOperations['relay']> => {
    await beforeRelay?.()
    expect(stored).toMatchObject(draft)
    throw new Error('Timed out awaiting relay')
  })
  const spent = jest.fn(async () => false)
  const finalizedSpend = jest.fn<
    ReturnType<PoolOperations['finalizedSpend']>,
    Parameters<PoolOperations['finalizedSpend']>
  >(async () => false)
  const paymentMaximum = jest.fn(async () => '0')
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
    paymentMaximum,
    spent,
    finalizedSpend,
    preparePayment,
    relay,
    confirmed: async () => undefined
  } as unknown as ReturnType<typeof createPoolOperations>)
  const approve = jest.fn(async () => true)
  const progress = jest.fn()
  const run = (action: PrivacyPoolAction) => privacyPoolsAction(action, approve, undefined, progress)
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
    expect(progress).not.toHaveBeenCalled()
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
    finalizedSpend.mockResolvedValueOnce(true)
    const limit = Promise.withResolvers<string>()
    const reconciled = Promise.withResolvers<void>()
    paymentMaximum.mockReturnValueOnce(limit.promise)
    clear.mockImplementationOnce(async () => {
      stored = null
      reconciled.resolve()
    })
    const refresh = run({ ...scope, action: 'refresh' })
    await reconciled.promise
    expect(clear).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(2500)
    expect(await refresh).toMatchObject({
      view: {
        relay: 'settled',
        synced: true,
        balances: expect.arrayContaining([
          { asset: 'ETH', screened: '0', availableInOnePayment: null, pending: '0', rejected: '0' }
        ])
      }
    })
    limit.resolve('0.01')
    expect(
      privacyPoolsView(scope).balances.find(({ asset }) => asset === 'ETH')?.availableInOnePayment
    ).toBeNull()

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

    const hash = `0x${'77'.repeat(32)}` as const
    const receipt = { blockNumber: '0x1234', gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00' }
    const unavailable = quoteId(await run({ ...scope, action: 'quote', ...draft }))
    finalizedSpend.mockResolvedValueOnce(undefined)
    expect(await run({ ...scope, action: 'confirm', quoteId: unavailable })).toMatchObject({
      success: false,
      error: privacyPoolFinalityUnavailable
    })
    expect(finalizedSpend).toHaveBeenLastCalledWith({ nullifier: ZeroHash })
    expect(relay).toHaveBeenCalledTimes(1)
    expect(stored).toBeNull()

    const fresh = quoteId(await run({ ...scope, action: 'quote', ...draft }))
    const relayReceipt = async () => {
      await beforeRelay?.()
      expect(progress).not.toHaveBeenCalled()
      await recordHash?.(hash)
      expect(stored).toMatchObject({ hash })
      expect(progress.mock.calls).toEqual([[{ phase: 'confirming', hash }]])
      return { hash, receipt }
    }
    relay.mockImplementationOnce(relayReceipt)
    expect(await run({ ...scope, action: 'confirm', quoteId: fresh })).toMatchObject({
      success: true,
      hash,
      view: { relay: 'finalizing' }
    })
    expect(progress.mock.calls).toEqual([
      [{ phase: 'confirming', hash }],
      [{ phase: 'updating-balance', hash, receipt }],
      [{ phase: 'confirmed', hash, receipt }]
    ])
    expect(stored).toMatchObject({ hash })

    await run({ ...scope, action: 'lock' })
    spent.mockResolvedValue(false)
    expect(await run({ ...scope, action: 'open' })).toMatchObject({ view: { relay: 'checking' } })
    expect(await run({ ...scope, action: 'quote', ...draft })).toMatchObject({ success: false })

    spent.mockResolvedValue(true)
    finalizedSpend.mockResolvedValueOnce(undefined)
    expect(await run({ ...scope, action: 'refresh' })).toMatchObject({
      view: { relay: 'finality-unavailable' }
    })
    expect(stored).toMatchObject({ hash })
    finalizedSpend.mockResolvedValueOnce(true)
    expect(await run({ ...scope, action: 'refresh' })).toMatchObject({ view: { relay: 'settled' } })
    expect(stored).toBeNull()

    progress.mockClear()
    spent.mockResolvedValue(false)
    const reorg = quoteId(await run({ ...scope, action: 'quote', ...draft }))
    relay.mockImplementationOnce(relayReceipt)
    expect(await run({ ...scope, action: 'confirm', quoteId: reorg })).toMatchObject({ success: false })
    expect(privacyPoolsView(scope).relay).toBe('checking')
    expect(progress.mock.calls.map(([status]) => status.phase)).toEqual(['confirming', 'updating-balance'])
    expect(stored).toMatchObject({ hash })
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
    tokenId: nativeAsset
  }
  const yieldNote = { ...note, commitment: `0x${'55'.repeat(32)}`, tokenId: yieldRoutes[1].ETH.share }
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
  const paymentMaximum = jest.fn(async (asset: string) => (asset === 'ETH' ? '0.000000000000001' : '0'))
  jest.mocked(createPoolOperations).mockReturnValue({
    sync: async () => [note, yieldNote],
    assetFor: () => 'ETH',
    recoverable: () => true,
    redeemValue: async () => 1000n,
    paymentMaximum,
    recoveryValues: async () => [
      { note, value: 1000n },
      { note: yieldNote, value: 1000n }
    ],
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
    expect(open.view.recoverable[0]).toMatchObject({
      createdAt: null,
      reference: '33333333',
      returnsShares: false
    })
    expect(open.view.recoverable[1]).toMatchObject({ reference: '55555555', returnsShares: true })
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
    paymentMaximum.mockRejectedValueOnce(new Error('Pool config lookup unavailable'))
    const refresh = await run({ ...scope, action: 'refresh' })
    if (!refresh.success) throw new Error(refresh.error)
    expect(refresh.view.synced).toBe(true)
    expect(refresh.view.balances.find(({ asset }) => asset === 'ETH')?.availableInOnePayment).toBeNull()
    expect(await run({ ...scope, action: 'recover', noteId: refresh.view.recoverable[0].id })).toMatchObject({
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

it('preserves idle state on pre-relay journal failure and clears a reserved note on recovery', async () => {
  const account = `0x${'11'.repeat(20)}`
  const scope = { account, chainId: 1 } as const
  const commitment = `0x${'66'.repeat(32)}` as const
  const note = {
    tokenId: nativeAsset,
    isOwned: true,
    ownerAddress: account,
    status: 'APPROVED',
    value: '1000000000000000000',
    commitment,
    createdAtBlock: '1'
  }
  const reservation: RelayReservation = {
    asset: 'ETH',
    purpose: 'send',
    amount: '0.5',
    recipient: `0x${'22'.repeat(20)}`,
    commitment,
    nullifier: `0x${'77'.repeat(32)}`,
    expiresAt: Date.now() - 1000,
    receive: '500000000000000000',
    fee: '1000000000000000'
  }
  let stored: RelayReservation | null = null
  const journal = {
    read: jest.fn(async () => stored),
    write: jest.fn(async () => {
      throw new Error('Disk full')
    }),
    clear: jest.fn(async () => {
      stored = null
    }),
    close: jest.fn()
  }
  jest.mocked(createRelayJournal).mockReturnValue(journal)
  let beforeRelay: (() => Promise<void>) | undefined
  jest.mocked(createPoolSession).mockImplementation(async (options) => {
    beforeRelay = options.beforeRelay
    return { keys: { viewingPrivateKey: '0x12' } } as Awaited<ReturnType<typeof createPoolSession>>
  })
  const txHash = `0x${'aa'.repeat(32)}` as const
  const spent = jest.fn(async () => false)
  const recover = jest.fn(async () => {
    spent.mockResolvedValue(true)
    return txHash
  })
  jest.mocked(createPoolOperations).mockReturnValue({
    sync: async () => [note],
    assetFor: () => 'ETH',
    recoverable: () => true,
    recoveryValues: async () => [{ note, value: BigInt(note.value) }],
    poolStatistics: async () => [],
    paymentMaximum: async () => '1',
    sharesBalance: async () => 0n,
    spent,
    finalizedSpend: async () => false,
    confirmed: async () => undefined,
    preparePayment: async (_intent, _notes, id: string) => ({
      view: {
        id,
        asset: 'ETH',
        purpose: 'send',
        recipient: reservation.recipient,
        receiveAmount: '0.5',
        fee: '0.001',
        total: '0.501',
        legacyNativeEth: true,
        expiresAt: Date.now() + 60_000,
        publicLinkRisk: false
      },
      reservation: { ...reservation, expiresAt: Date.now() + 60_000 }
    }),
    relay: async () => {
      await beforeRelay?.()
      return { hash: txHash }
    },
    recover
  } as unknown as ReturnType<typeof createPoolOperations>)
  const run = (action: PrivacyPoolAction) => privacyPoolsAction(action, async () => true)

  try {
    expect(await run({ ...scope, action: 'open' })).toMatchObject({ success: true })
    const quote = await run({
      ...scope,
      action: 'quote',
      asset: 'ETH',
      purpose: 'send',
      amount: '0.5',
      recipient: reservation.recipient
    })
    if (!quote.success || !quote.quote) throw new Error('Expected quote')
    const failed = await run({ ...scope, action: 'confirm', quoteId: quote.quote.id })
    expect(failed.success).toBe(false)
    expect(privacyPoolsView(scope).relay).toBe('idle')

    await run({ ...scope, action: 'lock' })
    stored = reservation
    const reopened = await run({ ...scope, action: 'open' })
    if (!reopened.success) throw new Error(reopened.error)
    expect(reopened.view.relay).toBe('retry')
    const recovered = await run({
      ...scope,
      action: 'recover',
      noteId: reopened.view.recoverable[0].id
    })
    expect(recovered).toMatchObject({ success: true, hash: txHash, view: { relay: 'idle' } })
    expect(journal.clear).toHaveBeenCalledTimes(1)
  } finally {
    await run({ ...scope, action: 'lock' })
  }
})
