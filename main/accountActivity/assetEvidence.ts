import type { ActivityRpc } from './evidence'
import { topicFor } from './evidence'
import type { SimulationEffect } from '../transaction/effects'

export type Transfer = Extract<SimulationEffect, { type: 'transfer' }>

const WRAPPED_ETH: Record<number, string> = {
  1: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
  8453: '0x4200000000000000000000000000000000000006'
}
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

export function verifiedWethAction(
  chainId: number,
  tx: { from: string; to: string | null; value: string; input: string },
  transfers: Transfer[]
): 'wrap' | 'unwrap' | undefined {
  const token = WRAPPED_ETH[chainId]
  if (tx.to !== token) return
  const wrap = tx.input.startsWith('0xd0e30db0')
  const unwrap = tx.input.startsWith('0x2e1a7d4d') && tx.input.length >= 74
  if (!wrap && !unwrap) return
  const amount = wrap ? BigInt(tx.value) : BigInt(`0x${tx.input.slice(10, 74)}`)
  if (amount === 0n || (unwrap && BigInt(tx.value) !== 0n)) return
  if (
    transfers.some(
      (effect) =>
        effect.standard === 'erc20' &&
        effect.token === token &&
        effect.from === (wrap ? ZERO_ADDRESS : tx.from) &&
        effect.to === (wrap ? tx.from : ZERO_ADDRESS) &&
        effect.amount === amount.toString()
    )
  )
    return wrap ? 'wrap' : 'unwrap'
  return undefined
}

export function tokenMovements(account: string, transfers: Transfer[]) {
  const amounts = new Map<string, bigint>()
  for (const effect of transfers) {
    if (effect.standard !== 'erc20' || !effect.amount || effect.amount === '0' || effect.from === effect.to)
      continue
    const amount = BigInt(effect.amount) * (effect.to === account ? 1n : -1n)
    amounts.set(effect.token, (amounts.get(effect.token) ?? 0n) + amount)
  }
  return amounts
}

export async function hasVerifiedTokenGain(
  rpc: ActivityRpc,
  block: { hash: string; parentHash: string },
  account: string,
  candidates: Array<[string, bigint]>
) {
  for (const [to, amount] of candidates) {
    try {
      const readBalance = async (blockHash: string) => {
        const balance = await rpc('eth_call', [
          { to, data: `0x70a08231${topicFor(account).slice(2)}` },
          { blockHash, requireCanonical: true }
        ])
        if (typeof balance !== 'string' || !/^0x[0-9a-fA-F]{64}$/u.test(balance))
          throw new Error('Invalid token balance result')
        return BigInt(balance)
      }
      const [before, after] = await Promise.all([readBalance(block.parentHash), readBalance(block.hash)])
      if (after - before === amount) return true
    } catch {
      // Other tracked tokens in the receipt may still have usable evidence.
    }
  }
  return false
}
