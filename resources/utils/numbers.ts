import BigNumber from 'bignumber.js'

import { MAX_HEX } from '../constants'

export const max = BigNumber(MAX_HEX, 16)

export function isUnlimited(amount: string) {
  return max.eq(amount)
}
