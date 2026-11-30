import { Interface, keccak256 } from 'ethers'
import { PERMIT2_ADDRESS } from '../signatures/permit2'
import {
  buildErc20AllowanceCalldata,
  parseErc20AllowanceResult
} from '../../resources/domain/transaction/allowance'
import { parseRpcQuantity } from '../../resources/domain/transaction/quantity'

const permit2 = new Interface([
  'event Approval(address indexed owner, address indexed token, address indexed spender, uint160 amount, uint48 expiration)',
  'event Permit(address indexed owner, address indexed token, address indexed spender, uint160 amount, uint48 expiration, uint48 nonce)',
  'event Lockdown(address indexed owner, address token, address spender)',
  'function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)',
  'function lockdown(tuple(address token, address spender)[] approvals)'
])

// The runtime contains chain-specific EIP-712 immutables.
const deployments: Readonly<Partial<Record<number, string>>> = Object.freeze({
  1: '0xc67d1657868aa5146eaf24fb879fb1fdec3d2d493b3683a61c9c2f4fb2851131',
  10: '0x375714c2c948abd47bf468552c0a842d0e8002ca721efd85061a1297d6824617',
  56: '0x48774d936722dd7002887f307f58bcddb3eeabad39149e7dcb5c08e4ebe3310f',
  137: '0xdb0dd198c1767513d04589d8b3da05423ddc97e543440f84afe0e216693af9bb',
  4663: '0x5208783f52488f7d3493e5e38311ab707c1d75457fe472a19b0b4d57d66a7fca',
  8453: '0xa67739abc3ede9dbdc0491636c67d6a14ac07fab9030c3f509b1eb7b11dff8ed',
  42161: '0x9e51dcb64cf56fc09a82cb41edbc17c6a2250f18dbd1b91e884c0aca02acd57c',
  43114: '0x081beff14e75c5a5c1e60740445f58d54ba0fef228148a11d3e4287dc3551cbb'
})

const ZERO = '0x0000000000000000000000000000000000000000'
const HASH = /^0x[0-9a-f]{64}$/iu
const LOG_DATA = /^0x(?:[0-9a-f]{64}){2,3}$/iu
const ALLOWANCE_RESULT = /^0x[0-9a-f]{192}$/iu
const MAX_UINT48 = (1n << 48n) - 1n
const MAX_UINT160 = (1n << 160n) - 1n

export const supportsPermit2Approvals = (chainId: number) => deployments[chainId] !== undefined
export const matchesPermit2Code = (chainId: number, codeHash: string) => deployments[chainId] === codeHash
export const permit2GrantTopics = ['Approval', 'Permit'].map((event) => permit2.getEvent(event)!.topicHash)
export const permit2ApprovalTopics = [...permit2GrantTopics, permit2.getEvent('Lockdown')!.topicHash]

export type Permit2ApprovalEffect = {
  type: 'permit2-approval'
  owner: string
  token: string
  spender: string
}

export function parsePermit2Approval(chainId: number, value: unknown): Permit2ApprovalEffect | undefined {
  if (!supportsPermit2Approvals(chainId) || !value || typeof value !== 'object') return
  const { address, topics, data, removed } = value as {
    address?: unknown
    topics?: unknown
    data?: unknown
    removed?: unknown
  }
  if (
    (removed !== undefined && removed !== false) ||
    typeof address !== 'string' ||
    address.toLowerCase() !== PERMIT2_ADDRESS ||
    !Array.isArray(topics) ||
    ![2, 4].includes(topics.length) ||
    !topics.every((topic) => typeof topic === 'string' && HASH.test(topic)) ||
    typeof data !== 'string' ||
    !LOG_DATA.test(data)
  )
    return

  try {
    const event = permit2.parseLog({ topics: topics.map((topic) => topic.toLowerCase()), data })
    if (!event) return
    const encoded = permit2.encodeEventLog(event.fragment, event.args)
    if (
      encoded.data.toLowerCase() !== data.toLowerCase() ||
      encoded.topics.length !== topics.length ||
      encoded.topics.some((topic, index) => topic.toLowerCase() !== topics[index].toLowerCase())
    )
      return
    const owner: string = event.args.getValue('owner')
    const token: string = event.args.getValue('token')
    const spender: string = event.args.getValue('spender')
    if (owner === ZERO || token === ZERO || spender === ZERO) return
    return {
      type: 'permit2-approval',
      owner: owner.toLowerCase(),
      token: token.toLowerCase(),
      spender: spender.toLowerCase()
    }
  } catch {
    return
  }
}

export const permit2LockdownData = (token: string, spender: string) =>
  permit2.encodeFunctionData('lockdown', [[[token, spender]]])

export async function readPermit2Allowance(
  { chainId, account, token, spender }: { chainId: number; account: string; token: string; spender: string },
  rpc: (chainId: number, method: string, params: unknown[]) => Promise<unknown>
) {
  if (!supportsPermit2Approvals(chainId)) return
  const header = await rpc(chainId, 'eth_getBlockByNumber', ['latest', false])
  if (!header || typeof header !== 'object' || !('hash' in header) || !('timestamp' in header)) return
  const { hash, timestamp } = header
  const seconds = parseRpcQuantity(timestamp)
  if (typeof hash !== 'string' || !HASH.test(hash) || seconds === undefined || seconds > MAX_UINT48) return
  const block = { blockHash: hash.toLowerCase(), requireCanonical: true }
  const [code, result, tokenResult] = await Promise.all([
    rpc(chainId, 'eth_getCode', [PERMIT2_ADDRESS, block]),
    rpc(chainId, 'eth_call', [
      { to: PERMIT2_ADDRESS, data: permit2.encodeFunctionData('allowance', [account, token, spender]) },
      block
    ]),
    rpc(chainId, 'eth_call', [
      { to: token, data: buildErc20AllowanceCalldata(account, PERMIT2_ADDRESS) },
      block
    ])
  ])
  if (
    typeof code !== 'string' ||
    !/^0x(?:[0-9a-f]{2}){1,24576}$/iu.test(code) ||
    !matchesPermit2Code(chainId, keccak256(code)) ||
    typeof result !== 'string' ||
    !ALLOWANCE_RESULT.test(result)
  )
    return
  const amount = BigInt('0x' + result.slice(2, 66))
  const expiration = BigInt('0x' + result.slice(66, 130))
  const nonce = BigInt('0x' + result.slice(130))
  const tokenAllowance = parseErc20AllowanceResult(tokenResult)
  if (amount > MAX_UINT160 || expiration > MAX_UINT48 || nonce > MAX_UINT48 || tokenAllowance === undefined)
    return
  const expired = seconds > expiration && amount > 0n
  const available = expired ? 0n : BigInt(tokenAllowance)
  return {
    amount: amount.toString(),
    expiration: Number(expiration),
    expired,
    availableAmount: (amount < available ? amount : available).toString()
  }
}
