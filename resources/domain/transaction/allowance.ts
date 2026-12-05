import { MAX_UINT256 } from './quantity'
import { hasSimulationEffects } from './effects'

import type { SimulationEffect } from '../../../main/transaction/effects'

const APPROVE_SELECTOR = '095ea7b3'
const ALLOWANCE_SELECTOR = 'dd62ed3e'
const ABI_WORD_HEX_LENGTH = 64
const ABI_ADDRESS_PADDING = '0'.repeat(24)
const ABI_CALL = new RegExp(`^0x[0-9a-fA-F]{${8 + ABI_WORD_HEX_LENGTH * 2}}$`)
const ABI_UINT256_RESULT = /^0x[0-9a-fA-F]{64}$/
const ADDRESS = /^0x[0-9a-fA-F]{40}$/

export interface Erc20ApprovalIntent {
  spender: string
  amount: string
}

export interface TokenAllowanceSnapshot {
  source: 'eth_call'
  token: string
  owner: string
  spender: string
  currentAmount: string
  requestedAmount: string
}

function normalizeAddress(value: unknown) {
  return typeof value === 'string' && ADDRESS.test(value) ? value.toLowerCase() : undefined
}

function encodeAddressWord(address: string) {
  return `${ABI_ADDRESS_PADDING}${address.slice(2)}`
}

export function parseErc20ApprovalIntent(calldata: unknown): Erc20ApprovalIntent | undefined {
  if (typeof calldata !== 'string' || !ABI_CALL.test(calldata)) return

  const encoded = calldata.slice(2).toLowerCase()
  if (encoded.slice(0, 8) !== APPROVE_SELECTOR) return

  const addressWord = encoded.slice(8, 8 + ABI_WORD_HEX_LENGTH)
  if (!addressWord.startsWith(ABI_ADDRESS_PADDING)) return

  return {
    spender: `0x${addressWord.slice(ABI_ADDRESS_PADDING.length)}`,
    amount: BigInt(`0x${encoded.slice(8 + ABI_WORD_HEX_LENGTH)}`).toString(10)
  }
}

type ApprovalSimulation = NonNullable<Parameters<typeof hasSimulationEffects>[0]> & {
  allowance?: TokenAllowanceSnapshot
  effects?: readonly SimulationEffect[]
}

export function tokenApprovalReview(
  transaction: { to?: unknown; from?: unknown; data?: unknown },
  simulation?: ApprovalSimulation
):
  | (Erc20ApprovalIntent & { kind: 'erc20' | 'erc721' | 'unknown'; allowance?: TokenAllowanceSnapshot })
  | undefined {
  const token = normalizeAddress(transaction.to)
  const owner = normalizeAddress(transaction.from)
  const intent = parseErc20ApprovalIntent(transaction.data)
  if (!token || !intent) return

  const allowance = simulation?.allowance
  const allowanceMatches =
    owner !== undefined &&
    normalizeAddress(allowance?.token) === token &&
    normalizeAddress(allowance?.owner) === owner &&
    normalizeAddress(allowance?.spender) === intent.spender &&
    allowance?.requestedAmount === intent.amount

  let erc20 = allowanceMatches
  let erc721 = false
  if (owner && hasSimulationEffects(simulation)) {
    for (const effect of simulation?.effects || []) {
      if (
        effect.type !== 'approval' ||
        normalizeAddress(effect.token) !== token ||
        normalizeAddress(effect.owner) !== owner ||
        normalizeAddress(effect.spender) !== intent.spender
      )
        continue
      if (effect.standard === 'erc20' && effect.amount === intent.amount) erc20 = true
      if (effect.standard === 'erc721' && effect.tokenId === intent.amount) erc721 = true
    }
  }

  const kind = erc20 === erc721 ? 'unknown' : erc721 ? 'erc721' : 'erc20'
  return { ...intent, kind, ...(kind === 'erc20' && allowanceMatches && { allowance }) }
}

export function buildErc20AllowanceCalldata(owner: unknown, spender: unknown) {
  const normalizedOwner = normalizeAddress(owner)
  const normalizedSpender = normalizeAddress(spender)
  if (!normalizedOwner || !normalizedSpender) return

  return `0x${ALLOWANCE_SELECTOR}${encodeAddressWord(normalizedOwner)}${encodeAddressWord(normalizedSpender)}`
}

export function parseErc20AllowanceResult(result: unknown) {
  if (typeof result !== 'string' || !ABI_UINT256_RESULT.test(result)) return

  const amount = BigInt(result)
  return amount <= MAX_UINT256 ? amount.toString(10) : undefined
}
