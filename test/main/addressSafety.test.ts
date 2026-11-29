import {
  assessOutboundAddresses,
  fingerprintOutboundAddresses,
  recordOutboundAddressFingerprints,
  recordOutboundAddresses,
  transactionOutboundTargets,
  walletCallsOutboundTargets
} from '../../main/addressSafety'
import {
  MAX_OUTBOUND_ADDRESS_MEMORY,
  OUTBOUND_ADDRESS_RETENTION_MS
} from '../../main/store/state/types/outboundAddressMemory'

const profile = '00000000-0000-4000-8000-000000000001'
const prior = `0x1234${'a'.repeat(32)}abcd`
const lookalike = `0x1234${'b'.repeat(32)}abcd`
const different = `0x5678${'c'.repeat(32)}dcba`

it('distinguishes an exact previous destination from a different full-address lookalike', () => {
  const memory = recordOutboundAddresses({}, profile, [prior], 1_000)

  expect(assessOutboundAddresses(memory, profile, [prior], 2_000).targets).toEqual([
    { address: prior, state: 'previous', lastSubmittedAt: 1_000 }
  ])
  expect(assessOutboundAddresses(memory, profile, [lookalike], 2_000).targets).toEqual([
    { address: lookalike, state: 'lookalike', matchingPositions: [0, 1, 2, 3, 36, 37, 38, 39] }
  ])
  expect(assessOutboundAddresses(memory, profile, [different], 2_000).targets).toEqual([
    { address: different, state: 'new' }
  ])
})

it.each([
  [`0x1235${'b'.repeat(32)}abcd`, [0, 1, 2, 36, 37, 38, 39]],
  [`0x1234${'b'.repeat(32)}bbcd`, [0, 1, 2, 3, 37, 38, 39]]
])('warns on three leading and four trailing matches or the reverse (%s)', (address, matchingPositions) => {
  const memory = recordOutboundAddresses({}, profile, [prior], 1_000)
  expect(assessOutboundAddresses(memory, profile, [address], 2_000).targets).toEqual([
    { address, state: 'lookalike', matchingPositions }
  ])
})

it('persists a profile-bound digest, bounded samples, and the latest submitted time', () => {
  const memory = recordOutboundAddresses({}, profile, [prior.toUpperCase()], 1_000)
  const [digest] = Object.keys(memory)

  expect(digest).toMatch(/^[0-9a-f]{64}$/u)
  expect(memory[digest]).toEqual({
    digest,
    prefix: '1234',
    suffix: 'abcd',
    middle: 'aaaaaaaa',
    lastSubmittedAt: 1_000
  })
  expect(JSON.stringify(memory)).not.toContain(prior.slice(6, -4))
  expect(recordOutboundAddresses(memory, profile, [prior], 2_000)[digest].lastSubmittedAt).toBe(2_000)
})

it('uses middle matches with two differing ends and retains exact legacy recognition', () => {
  const used = '0x1234ef7819ab2dec3456789abcdef013579acdfe'
  const similar = '0x1334ef7818ab2dec3446789abdcef003579acdee'
  const fresh = recordOutboundAddresses({}, profile, [used], 1_000)
  const [{ middle: _middle, ...legacyEntry }] = Object.values(fresh)
  const legacy = { [legacyEntry.digest]: legacyEntry }

  expect(assessOutboundAddresses(legacy, profile, [used, similar], 2_000).targets).toEqual([
    { address: used, state: 'previous', lastSubmittedAt: 1_000 },
    { address: similar, state: 'new' }
  ])
  expect(
    assessOutboundAddresses(
      recordOutboundAddresses(legacy, profile, [used], 1_500),
      profile,
      [similar],
      2_000
    ).targets
  ).toEqual([
    {
      address: similar,
      state: 'lookalike',
      matchingPositions: [0, 2, 3, 7, 11, 15, 19, 23, 27, 31, 35, 36, 37, 39]
    }
  ])
})

it('keeps middle samples when an older pending fingerprint settles', () => {
  const fresh = recordOutboundAddresses({}, profile, [prior], 1_000)
  const [{ digest, prefix, suffix, middle }] = Object.values(fresh)
  expect(recordOutboundAddressFingerprints(fresh, [{ digest, prefix, suffix }], 2_000)[digest]).toEqual({
    digest,
    prefix,
    suffix,
    middle,
    lastSubmittedAt: 2_000
  })
})

it('requires diverse middle matches when an end differs', () => {
  const first = `0x${'0'.repeat(36)}8001`
  const second = `0x${'0'.repeat(36)}8002`
  const memory = recordOutboundAddresses({}, profile, [first], 1_000)
  expect(assessOutboundAddresses(memory, profile, [second], 2_000).targets).toEqual([
    { address: second, state: 'new' }
  ])
})

it('merges a restart-safe fingerprint without needing the raw destination again', () => {
  const fingerprints = fingerprintOutboundAddresses(profile, [prior])
  const memory = recordOutboundAddressFingerprints({}, fingerprints, 1_000)
  const [digest] = Object.keys(memory)

  expect(memory[digest]).toEqual({ ...fingerprints[0], lastSubmittedAt: 1_000 })
  expect(JSON.stringify(fingerprints)).not.toContain(prior.slice(6, -4))
})

it('drops expired entries and deterministically caps the most recent distinct destinations', () => {
  const addresses = Array.from(
    { length: MAX_OUTBOUND_ADDRESS_MEMORY + 1 },
    (_, index) => `0x${index.toString(16).padStart(40, '0')}`
  )
  const memory = addresses.reduce(
    (current, address, index) => recordOutboundAddresses(current, profile, [address], index + 1),
    {}
  )

  expect(Object.keys(memory)).toHaveLength(MAX_OUTBOUND_ADDRESS_MEMORY)
  expect(
    assessOutboundAddresses(memory, profile, [addresses[0]], addresses.length + 1).targets[0].state
  ).toBe('new')
  expect(
    assessOutboundAddresses(
      recordOutboundAddresses({}, profile, [prior], 1),
      profile,
      [prior],
      OUTBOUND_ADDRESS_RETENTION_MS + 2
    ).targets[0].state
  ).toBe('new')
})

it('extracts direct, decoded ERC-20, and wallet-call targets without duplicates or malformed values', () => {
  expect(
    transactionOutboundTargets({
      data: { to: prior },
      recognizedActions: [
        { id: 'erc20:transfer', data: { recipient: { address: lookalike } } },
        { id: 'erc20:approve', data: { spender: { address: different } } },
        { id: 'erc20:revoke', data: { spender: { address: different } } },
        { id: 'unknown', data: { recipient: { address: `0x${'d'.repeat(40)}` } } }
      ]
    } as never)
  ).toEqual([prior, lookalike, different])
  expect(
    walletCallsOutboundTargets({
      calls: [{ to: prior }, { to: prior.toUpperCase() }, { data: '0x' }]
    } as never)
  ).toEqual([prior])
})

it('fails closed on invalid persistence inputs without blocking a review when profile identity is absent', () => {
  expect(() => recordOutboundAddresses({}, 'not-a-profile', [prior], 1)).toThrow(/profile identity/u)
  expect(() => recordOutboundAddresses({}, profile, [prior], Number.NaN)).toThrow(/timestamp/u)
  expect(assessOutboundAddresses({ poisoned: true }, '', [prior], 1).targets).toEqual([
    { address: prior, state: 'new' }
  ])
})
