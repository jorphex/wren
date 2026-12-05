import type { Token } from '../../store/state'

export interface TokensByChain {
  [chainId: number]: Token[]
}

export function groupByChain(grouped: TokensByChain, token: Token) {
  ;(grouped[token.chainId] ??= []).push(token)
  return grouped
}
