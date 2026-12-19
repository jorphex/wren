import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { createRelayJournal } from '../../../main/privacyPools/journal'

const createRng = (seed) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const makeReservation = (step) => ({
  asset: step % 2 === 0 ? 'ETH' : 'USDC',
  purpose: step % 3 === 0 ? 'unshield' : 'send',
  amount: String(1000 + step),
  recipient: '0x1111111111111111111111111111111111111111',
  commitment: `0x${step.toString(16).padStart(64, '0')}`,
  nullifier: `0x${(step + 1).toString(16).padStart(64, 'a')}`,
  expiresAt: 1_800_000_000_000 + step * 1000,
  receive: String(900 + step),
  fee: '100'
})

describe('Stateful invariant model checks', () => {
  let root

  beforeEach(async () => {
    jest.useRealTimers()
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'wren-state-machine-'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  test('Privacy Pools relay journal preserves durability and never writes with a zeroed key after close()', async () => {
    const rng = createRng(0x57a7e001)
    const account = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const secret = `0x${'5a'.repeat(32)}`

    // Stateful randomized transitions against a reference model.
    let journal = createRelayJournal(root, 1, account, secret)
    let model = null
    let closed = false

    for (let step = 1; step <= 40; step++) {
      const roll = rng()
      if (roll < 0.35) {
        const entry = makeReservation(step)
        if (closed) {
          await expect(journal.write(entry)).rejects.toThrow('Relay journal is closed')
        } else {
          await journal.write(entry)
          model = entry
        }
      } else if (roll < 0.65) {
        if (closed) {
          await expect(journal.read()).rejects.toThrow('Relay journal is closed')
        } else {
          await expect(journal.read()).resolves.toEqual(model)
        }
      } else if (roll < 0.8) {
        if (closed) {
          await expect(journal.clear()).rejects.toThrow('Relay journal is closed')
        } else {
          await journal.clear()
          model = null
        }
      } else if (!closed) {
        journal.close()
        closed = true
      } else {
        // Reopen with the same secret: persisted state must match the last committed open write.
        journal = createRelayJournal(root, 1, account, secret)
        closed = false
        await expect(journal.read()).resolves.toEqual(model)
      }
    }

    if (!closed) journal.close()

    // Explicit counterexample test: concurrent write() + close() must never leave an unreadable zero-key file.
    const baseline = makeReservation(999)
    const writer = createRelayJournal(root, 1, account, secret)
    await writer.write(baseline)
    const racingWrite = writer.write(makeReservation(1000))
    writer.close()
    await expect(racingWrite).rejects.toThrow('Relay journal is closed')

    const reopened = createRelayJournal(root, 1, account, secret)
    try {
      await expect(reopened.read()).resolves.toEqual(baseline)
    } finally {
      reopened.close()
    }
  })

  test('Privacy Pools observed spends journal persists across restarts and rejects post-close access', async () => {
    const account = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    const secret = `0x${'7c'.repeat(32)}`
    const commitment = `0x${'12'.repeat(32)}`

    const writer = createRelayJournal(root, 1, account, secret)
    await expect(writer.readObservedSpends()).resolves.toEqual({})
    await writer.writeObservedSpends({ [commitment]: '0x64' })
    writer.close()

    await expect(writer.readObservedSpends()).rejects.toThrow('Relay journal is closed')
    await expect(writer.writeObservedSpends({ [commitment]: '0x65' })).rejects.toThrow(
      'Relay journal is closed'
    )

    // Simulated restart: fresh journal with same secret reads back observed spends.
    const restarted = createRelayJournal(root, 1, account, secret)
    try {
      await expect(restarted.readObservedSpends()).resolves.toEqual({ [commitment]: '0x64' })
    } finally {
      restarted.close()
    }

    // Wrong secret must fail GCM authentication.
    const wrongSecret = createRelayJournal(root, 1, account, `0x${'ff'.repeat(32)}`)
    try {
      await expect(wrongSecret.readObservedSpends()).rejects.toThrow()
    } finally {
      wrongSecret.close()
    }
  })
})
