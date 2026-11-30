import { z } from 'zod'
import { keccak256 } from 'ethers'
import { APPROVAL_TOPIC, APPROVAL_FOR_ALL_TOPIC } from '../transaction/effects'
import { PERMIT2_ADDRESS } from '../signatures/permit2'
import { permit2ApprovalTopics, supportsPermit2Approvals } from '../tokenApprovals/permit2'

const Hash = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/u)
  .transform((value) => value.toLowerCase())
const Address = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/u)
  .transform((value) => value.toLowerCase())
const Quantity = z
  .string()
  .regex(/^0x(?:0|[1-9a-fA-F][0-9a-fA-F]*)$/u)
  .max(66)
  .transform((value) => value.toLowerCase())
const Transaction = z.object({
  hash: Hash,
  from: Address,
  to: Address.nullable(),
  value: Quantity,
  input: z
    .string()
    .regex(/^0x(?:[0-9a-fA-F]{2})*$/u)
    .transform((value) => value.toLowerCase())
})
export const Header = z.object({
  number: Quantity,
  hash: Hash,
  parentHash: Hash,
  timestamp: Quantity,
  logsBloom: z
    .string()
    .regex(/^0x[0-9a-fA-F]{512}$/u)
    .transform((value) => value.toLowerCase())
    .optional()
})
const BlockSchema = Header.extend({ transactions: z.array(Transaction).max(10000) })
const ReceiptSchema = z.object({
  transactionHash: Hash,
  blockHash: Hash,
  blockNumber: Quantity,
  status: z.enum(['0x0', '0x1']),
  logs: z.array(z.unknown()).max(10000)
})
const Log = z.object({
  transactionHash: Hash,
  blockHash: Hash,
  blockNumber: Quantity,
  removed: z.boolean().optional()
})
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const SINGLE = '0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62'
const BATCH = '0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb'
export const hex = (n: number) => `0x${n.toString(16)}`
export const height = (value: unknown) => {
  const number = Number(BigInt(Quantity.parse(value)))
  if (!Number.isSafeInteger(number)) throw new Error('Invalid activity block height')
  return number
}
function bloomContains(bloom: string, value: string) {
  const digest = keccak256(value).slice(2)
  const bits = BigInt(bloom)
  return [0, 4, 8].every(
    (offset) => (bits & (1n << BigInt(parseInt(digest.slice(offset, offset + 4), 16) & 2047))) !== 0n
  )
}

type Block = z.infer<typeof BlockSchema>
type Receipt = z.infer<typeof ReceiptSchema>
export type ActivityRpc = (method: string, params: readonly unknown[]) => Promise<unknown>
type TopicFilter = (string | string[] | null)[]
type EventFilter = { topics: TopicFilter; address?: string }
export type BlockEvidence = {
  block: Block
  hashes: Set<string>
  receipts?: Map<string, Receipt>
  partial: boolean
}

export const topicFor = (account: string) => `0x${account.slice(2).padStart(64, '0')}`
export const approvalFilter = (account: string) => [
  [APPROVAL_TOPIC, APPROVAL_FOR_ALL_TOPIC],
  topicFor(account)
]

export async function readBlocks(
  rpc: ActivityRpc,
  from: number,
  to: number,
  parentHash?: string,
  allowPrefix = false
) {
  const blocks: Block[] = []
  for (let number = from; number <= to; number++) {
    let block
    try {
      block = BlockSchema.parse(await rpc('eth_getBlockByNumber', [hex(number), true]))
    } catch (error) {
      if (!allowPrefix) throw error
      break
    }
    if (height(block.number) !== number || (parentHash && block.parentHash !== parentHash))
      throw new Error('Activity block ancestry changed')
    blocks.push(block)
    parentHash = block.hash
  }
  return blocks
}

function validateReceipt(value: unknown, block: Pick<Block, 'number' | 'hash'>, hash: string): Receipt {
  const receipt = ReceiptSchema.parse(value)
  if (
    receipt.transactionHash !== hash ||
    receipt.blockHash !== block.hash ||
    receipt.blockNumber !== block.number
  )
    throw new Error('Activity receipt block mismatch')
  return receipt
}

export async function readReceipt(rpc: ActivityRpc, block: Pick<Block, 'number' | 'hash'>, hash: string) {
  return validateReceipt(await rpc('eth_getTransactionReceipt', [hash]), block, hash)
}

const possible = (block: Block, { topics, address }: EventFilter) =>
  !block.logsBloom ||
  ((!address || bloomContains(block.logsBloom, address)) &&
    topics.every(
      (topic) =>
        topic === null ||
        (Array.isArray(topic) ? topic : [topic]).some((value) => bloomContains(block.logsBloom!, value))
    ))

function matches(log: unknown, { topics: filter, address }: EventFilter) {
  if (!log || typeof log !== 'object' || !('topics' in log) || !Array.isArray(log.topics)) return false
  if (
    address &&
    (!('address' in log) || typeof log.address !== 'string' || address !== log.address.toLowerCase())
  )
    return false
  const topics = log.topics.map((topic: unknown) => (typeof topic === 'string' ? topic.toLowerCase() : ''))
  return filter.every(
    (rule, index) => rule === null || (Array.isArray(rule) ? rule : [rule]).includes(topics[index] || '')
  )
}

export async function readEventCandidates(
  rpc: ActivityRpc,
  blocks: Block[],
  accounts: string[],
  chainId: number,
  approvalsOnly = false
) {
  const evidence: BlockEvidence[] = blocks.map((block) => ({ block, hashes: new Set(), partial: false }))
  if (!evidence.length) return evidence
  const byNumber = new Map(evidence.map((item) => [item.block.number, item]))
  const filters: EventFilter[] = []
  const permit2Filters: EventFilter[] = []
  for (let offset = 0; offset < accounts.length; offset += 50) {
    const topics = accounts.slice(offset, offset + 50).map(topicFor)
    if (!approvalsOnly)
      filters.push(
        { topics: [TRANSFER, topics] },
        { topics: [TRANSFER, null, topics] },
        { topics: [[SINGLE, BATCH], null, topics] },
        { topics: [[SINGLE, BATCH], null, null, topics] }
      )
    filters.push({ topics: [[APPROVAL_TOPIC, APPROVAL_FOR_ALL_TOPIC], topics] })
    if (supportsPermit2Approvals(chainId))
      permit2Filters.push({ address: PERMIT2_ADDRESS, topics: [permit2ApprovalTopics, topics] })
  }
  const remaining: EventFilter[] = []
  for (const group of [filters, permit2Filters]) {
    const applicable = group.filter((filter) => blocks.some((block) => possible(block, filter)))
    let index = 0
    try {
      for (; index < applicable.length; index++) {
        const logs = await readLogs(rpc, {
          fromBlock: blocks[0]!.number,
          toBlock: blocks[blocks.length - 1]!.number,
          ...applicable[index]
        })
        for (const log of logs) {
          const item = byNumber.get(log.blockNumber)
          if (log.removed || !item || item.block.hash !== log.blockHash)
            throw new Error('Activity log block mismatch')
          item.hashes.add(log.transactionHash)
        }
      }
    } catch {
      remaining.push(...applicable.slice(index))
    }
  }
  if (remaining.length) {
    // Some configured RPCs require a contract address on eth_getLogs. A
    // complete receipt set can establish the same evidence for a known block.
    for (const item of evidence) {
      const { block } = item
      const blockFilters = remaining.filter((filter) => possible(block, filter))
      if (!blockFilters.length) continue
      try {
        const receipts = z
          .array(ReceiptSchema)
          .max(10000)
          .parse(await rpc('eth_getBlockReceipts', [block.number]))
        const byHash = new Map(receipts.map((receipt) => [receipt.transactionHash, receipt]))
        if (receipts.length !== block.transactions.length || byHash.size !== receipts.length)
          throw new Error('Incomplete Activity block receipts')
        for (const tx of block.transactions) validateReceipt(byHash.get(tx.hash), block, tx.hash)
        item.receipts = byHash
        for (const receipt of receipts) {
          if (
            receipt.status === '0x1' &&
            receipt.logs.some((log) => blockFilters.some((filter) => matches(log, filter)))
          )
            item.hashes.add(receipt.transactionHash)
        }
      } catch {
        item.partial = true
      }
    }
  }
  return evidence
}

export async function readLogs(rpc: ActivityRpc, filter: Record<string, unknown>) {
  return z
    .array(Log)
    .max(10000)
    .parse(await rpc('eth_getLogs', [filter]))
}
