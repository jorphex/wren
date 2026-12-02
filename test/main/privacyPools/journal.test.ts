import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRelayJournal, type RelayReservation } from '../../../main/privacyPools/journal'

it('restores the exact reserved payment with its account key and rejects tampered ciphertext', async () => {
  const profile = await mkdtemp(path.join(tmpdir(), 'wren-pool-test-'))
  const account = `0x${'aa'.repeat(20)}`
  const key = `0x${'bb'.repeat(32)}`
  const file = path.join(profile, 'privacy-pools', `8453-${account}.relay`)
  const reservation = {
    asset: 'USDC',
    purpose: 'send',
    amount: '15.2',
    addFeeOnTop: false,
    tokenId: '0x4a5B11c3898367664D94B43bE1DcEA163BB1D094',
    receive: '15200000',
    fee: '1234567',
    recipient: `0x${'cc'.repeat(20)}`,
    commitment: `0x${'dd'.repeat(32)}`,
    nullifier: `0x${'ee'.repeat(32)}`,
    expiresAt: 1_796_200_000_000
  } satisfies RelayReservation
  try {
    const journal = createRelayJournal(profile, 8453, account, key)
    expect(await journal.read()).toBeNull()
    await journal.write(reservation)
    journal.close()

    const bytes = await readFile(file)
    expect(bytes.includes(Buffer.from(reservation.recipient))).toBe(false)
    expect(bytes.includes(Buffer.from(reservation.nullifier))).toBe(false)
    const restored = createRelayJournal(profile, 8453, account, key)
    const other = createRelayJournal(profile, 8453, account, `0x${'ff'.repeat(32)}`)
    expect(await restored.read()).toEqual(reservation)
    await expect(other.read()).rejects.toThrow()
    other.close()

    bytes[13] ^= 1
    await writeFile(file, bytes)
    await expect(restored.read()).rejects.toThrow()
    await restored.clear()
    expect(await restored.read()).toBeNull()
    restored.close()
  } finally {
    await rm(profile, { recursive: true, force: true })
  }
})
