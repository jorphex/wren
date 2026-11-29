import { Interface } from 'ethers'
import {
  buildErc20AllowanceCalldata,
  parseErc20AllowanceResult
} from '../../resources/domain/transaction/allowance'
import { erc20Interface } from '../../resources/contracts'
import type { TokenApprovalObservation } from '../../resources/domain/tokenApprovals'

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

export type NftApprovalRevocation =
  | Readonly<{ kind: 'nft-token'; token: string; tokenId: string }>
  | Readonly<{ kind: 'nft-operator'; token: string; spender: string }>

export function revokeNftApprovalData(revocation: NftApprovalRevocation) {
  return revocation.kind === 'nft-token'
    ? erc20Interface.encodeFunctionData('approve', [ZERO, revocation.tokenId])
    : nft.encodeFunctionData('setApprovalForAll', [revocation.spender, false])
}

export function nftRevocationFor(
  entry: Pick<TokenApprovalObservation, 'kind' | 'token' | 'spender' | 'tokenId'>
): NftApprovalRevocation | undefined {
  if (entry.kind === 'nft-operator') return { kind: entry.kind, token: entry.token, spender: entry.spender }
  if (entry.kind === 'nft-token' && entry.tokenId !== undefined)
    return { kind: entry.kind, token: entry.token, tokenId: entry.tokenId }
  return undefined
}

export function revokeApprovalData(
  entry: Pick<TokenApprovalObservation, 'kind' | 'token' | 'spender' | 'tokenId'>
) {
  const revocation = nftRevocationFor(entry)
  return revocation
    ? revokeNftApprovalData(revocation)
    : erc20Interface.encodeFunctionData('approve', [entry.spender, '0'])
}
