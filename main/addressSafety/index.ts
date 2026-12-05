import { createHash } from 'crypto'

import type { TransactionRequest, WalletCallsRequest } from '../accounts/types'
import {
  MAX_OUTBOUND_ADDRESS_MEMORY,
  OutboundAddressFingerprintSchema,
  pruneOutboundAddressMemory
} from '../store/state/types/outboundAddressMemory'
import type { OutboundAddressFingerprint } from '../store/state/types/outboundAddressMemory'
import type { AddressSafetyAssessment } from './types'
import { parseErc20ApprovalIntent } from '../../resources/domain/transaction/allowance'

const ADDRESS = /^0x[0-9a-f]{40}$/iu
const PROFILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const validProfileId = (value: unknown): value is string =>
  typeof value === 'string' && PROFILE_ID.test(value)

const normalizeAddress = (value: unknown) =>
  typeof value === 'string' && ADDRESS.test(value) ? value.toLowerCase() : undefined

const addressDigest = (instanceId: string, address: string) => {
  if (!validProfileId(instanceId)) throw new Error('Address safety requires a valid profile identity')
  return createHash('sha256').update(`wren-address-safety-v1:${instanceId}:${address}`, 'utf8').digest('hex')
}

const PREFIX_POSITIONS = [0, 1, 2, 3]
const SUFFIX_POSITIONS = [36, 37, 38, 39]
const MIDDLE_POSITIONS = [7, 11, 15, 19, 23, 27, 31, 35]

const sampleAddress = (address: string) => ({
  prefix: address.slice(2, 6),
  suffix: address.slice(-4),
  middle: MIDDLE_POSITIONS.map((position) => address[position + 2]).join('')
})

const matchingPositions = (positions: number[], current: string, previous: string) =>
  positions.filter((_, index) => current[index] === previous[index])

function findLookalike(entries: OutboundAddressFingerprint[], address: string) {
  const sample = sampleAddress(address)
  let best: number[] | undefined
  for (const entry of entries) {
    const prefix = matchingPositions(PREFIX_POSITIONS, sample.prefix, entry.prefix)
    const suffix = matchingPositions(SUFFIX_POSITIONS, sample.suffix, entry.suffix)
    const ends = prefix.length + suffix.length
    if (ends < 6) continue

    const middle = entry.middle ? matchingPositions(MIDDLE_POSITIONS, sample.middle, entry.middle) : []
    const contiguousEnds =
      (suffix.length === 4 && sample.prefix.slice(0, 3) === entry.prefix.slice(0, 3)) ||
      (prefix.length === 4 && sample.suffix.slice(1) === entry.suffix.slice(1))
    if (!contiguousEnds) {
      // Repeated characters in system or vanity addresses offer weak evidence.
      if (middle.length < 4 || new Set(middle.map((position) => address[position + 2])).size < 3) continue
    }

    const matches = [...prefix, ...middle, ...suffix]
    if (!best || matches.length > best.length) best = matches
  }
  return best
}

export const fingerprintOutboundAddresses = (
  instanceId: string,
  addresses: readonly unknown[]
): OutboundAddressFingerprint[] =>
  addresses
    .flatMap((candidate) => normalizeAddress(candidate) || [])
    .filter((address, index, normalized) => normalized.indexOf(address) === index)
    .slice(0, MAX_OUTBOUND_ADDRESS_MEMORY)
    .map((address) => ({ digest: addressDigest(instanceId, address), ...sampleAddress(address) }))

export const recordOutboundAddressFingerprints = (
  value: unknown,
  fingerprints: readonly unknown[],
  now = Date.now()
) => {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid address-safety timestamp')
  const memory = pruneOutboundAddressMemory(value, now)
  for (const candidate of fingerprints.slice(0, MAX_OUTBOUND_ADDRESS_MEMORY)) {
    const parsed = OutboundAddressFingerprintSchema.safeParse(candidate)
    if (!parsed.success) continue
    const { digest } = parsed.data
    const middle = parsed.data.middle ?? memory[digest]?.middle
    memory[digest] = { ...parsed.data, ...(middle ? { middle } : {}), lastSubmittedAt: now }
  }
  return pruneOutboundAddressMemory(memory, now)
}

export const transactionOutboundTargets = (
  request: Pick<TransactionRequest, 'data' | 'recognizedActions'>
) => {
  const targets: unknown[] = [request.data?.to, parseErc20ApprovalIntent(request.data?.data)?.spender]
  for (const action of request.recognizedActions || []) {
    const data = action?.data as Record<string, unknown> | undefined
    if (!data) continue
    if (action.id === 'erc20:transfer') {
      targets.push((data['recipient'] as Record<string, unknown> | undefined)?.['address'])
    } else if (action.id === 'erc20:approve' || action.id === 'erc20:revoke') {
      targets.push((data['spender'] as Record<string, unknown> | undefined)?.['address'])
    }
  }
  return [...new Set(targets.flatMap((target) => normalizeAddress(target) || []))].slice(
    0,
    MAX_OUTBOUND_ADDRESS_MEMORY
  )
}

export const walletCallsOutboundTargets = (request: Pick<WalletCallsRequest, 'calls'>) =>
  [
    ...new Set(
      (request.calls || []).flatMap((call) =>
        [call?.to, parseErc20ApprovalIntent(call?.data)?.spender].flatMap(
          (address) => normalizeAddress(address) || []
        )
      )
    )
  ].slice(0, MAX_OUTBOUND_ADDRESS_MEMORY)

export const recordOutboundAddresses = (
  value: unknown,
  instanceId: string,
  addresses: readonly unknown[],
  now = Date.now()
) => {
  return recordOutboundAddressFingerprints(value, fingerprintOutboundAddresses(instanceId, addresses), now)
}

export const assessOutboundAddresses = (
  value: unknown,
  instanceId: string,
  addresses: readonly unknown[],
  assessedAt = Date.now()
): AddressSafetyAssessment => {
  if (!Number.isSafeInteger(assessedAt) || assessedAt < 0) {
    throw new Error('Invalid address-safety timestamp')
  }
  const memory = pruneOutboundAddressMemory(value, assessedAt)
  const entries = Object.values(memory)
  const profileAvailable = validProfileId(instanceId)
  const targets = [...new Set(addresses.flatMap((candidate) => normalizeAddress(candidate) || []))]
    .slice(0, MAX_OUTBOUND_ADDRESS_MEMORY)
    .map((address) => {
      const exact = profileAvailable ? memory[addressDigest(instanceId, address)] : undefined
      if (exact) return { address, state: 'previous' as const, lastSubmittedAt: exact.lastSubmittedAt }
      const matches = findLookalike(entries, address)
      return matches
        ? { address, state: 'lookalike' as const, matchingPositions: matches }
        : { address, state: 'new' as const }
    })
  const fingerprint = createHash('sha256')
    .update(targets.map(({ address, state }) => `${address}:${state}`).join('|'), 'utf8')
    .digest('hex')
  return Object.freeze({ assessedAt, fingerprint, targets: Object.freeze(targets) })
}
