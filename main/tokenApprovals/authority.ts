import { Interface } from 'ethers'
import {
  buildErc20AllowanceCalldata,
  parseErc20AllowanceResult
} from '../../resources/domain/transaction/allowance'
import { erc20Interface } from '../../resources/contracts'
import type { TokenApprovalObservation } from '../../resources/domain/tokenApprovals'
import { PERMIT2_ADDRESS } from '../signatures/permit2'
import { permit2LockdownData, readPermit2Allowance } from './permit2'

const ZERO = '0x0000000000000000000000000000000000000000'
const HASH = /^0x[0-9a-f]{64}$/iu
const ADDRESS_REPLY = /^0x0{24}[0-9a-f]{40}$/iu
const nft = new Interface([
  'function ownerOf(uint256) view returns (address)',
  'function getApproved(uint256) view returns (address)',
  'function isApprovedForAll(address,address) view returns (bool)',
  'function setApprovalForAll(address,bool)'
])
const addressResult = (value: unknown) =>
  typeof value === 'string' && ADDRESS_REPLY.test(value) ? `0x${value.slice(-40).toLowerCase()}` : undefined

type Rpc = (chainId: number, method: string, params: unknown[]) => Promise<unknown>

export async function readApprovalAuthority(entry: TokenApprovalObservation, rpc: Rpc) {
  if (entry.kind === 'permit2') {
    const state = await readPermit2Allowance(entry, rpc)
    if (!state) return
    const { amount, ...permit2 } = state
    return { amount, permit2 }
  }
  const call = (data: string | undefined, block: unknown = 'latest') =>
    rpc(entry.chainId, 'eth_call', [{ to: entry.token, data }, block])
  if (entry.kind === 'nft-operator') {
    const amount = parseErc20AllowanceResult(
      await call(nft.encodeFunctionData('isApprovedForAll', [entry.account, entry.spender]))
    )
    return amount === '0' || amount === '1' ? { amount } : undefined
  }
  if (entry.kind === 'nft-token') {
    const block = await rpc(entry.chainId, 'eth_getBlockByNumber', ['latest', false])
    const hash = block && typeof block === 'object' && 'hash' in block ? block.hash : undefined
    if (typeof hash !== 'string' || !HASH.test(hash)) return
    const canonical = { blockHash: hash.toLowerCase(), requireCanonical: true }
    const token = [entry.tokenId]
    const owner = addressResult(await call(nft.encodeFunctionData('ownerOf', token), canonical))
    if (!owner) return
    if (owner !== entry.account) return { amount: '0' }
    const spender = addressResult(await call(nft.encodeFunctionData('getApproved', token), canonical))
    if (spender) return { amount: spender === ZERO ? '0' : '1', spender }
    return
  }
  const amount = parseErc20AllowanceResult(
    await call(buildErc20AllowanceCalldata(entry.account, entry.spender))
  )
  return amount === undefined ? undefined : { amount }
}

export type ApprovalRevocation =
  | Readonly<{ kind: 'nft-token'; token: string; tokenId: string }>
  | Readonly<{ kind: 'nft-operator'; token: string; spender: string }>
  | Readonly<{ kind: 'permit2'; token: string; spender: string }>

export const approvalRevocationTarget = (entry: Pick<TokenApprovalObservation, 'kind' | 'token'>) =>
  entry.kind === 'permit2' ? PERMIT2_ADDRESS : entry.token

export function revokeScopedApprovalData(revocation: ApprovalRevocation) {
  if (revocation.kind === 'permit2') return permit2LockdownData(revocation.token, revocation.spender)
  return revocation.kind === 'nft-token'
    ? erc20Interface.encodeFunctionData('approve', [ZERO, revocation.tokenId])
    : nft.encodeFunctionData('setApprovalForAll', [revocation.spender, false])
}

export function approvalRevocationFor(
  entry: Pick<TokenApprovalObservation, 'kind' | 'token' | 'spender' | 'tokenId'>
): ApprovalRevocation | undefined {
  if (entry.kind === 'nft-operator' || entry.kind === 'permit2')
    return { kind: entry.kind, token: entry.token, spender: entry.spender }
  if (entry.kind === 'nft-token' && entry.tokenId !== undefined)
    return { kind: entry.kind, token: entry.token, tokenId: entry.tokenId }
  return undefined
}

export function revokeApprovalData(
  entry: Pick<TokenApprovalObservation, 'kind' | 'token' | 'spender' | 'tokenId'>
) {
  const revocation = approvalRevocationFor(entry)
  return revocation
    ? revokeScopedApprovalData(revocation)
    : erc20Interface.encodeFunctionData('approve', [entry.spender, '0'])
}
