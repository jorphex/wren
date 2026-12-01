import type { ObservedActivity } from '../../../main/store/state/types/accountActivity'
export const observedActivityLabels: Record<ObservedActivity['action'], string> = {
  received: 'Received assets',
  'received-token': 'Received assets',
  'token-event': 'Token event',
  sent: 'Sent assets',
  transfer: 'Transfer',
  approve: 'Approve',
  deposit: 'Deposit',
  withdraw: 'Withdraw',
  wrap: 'Wrapped ETH',
  unwrap: 'Unwrapped WETH',
  redeem: 'Redeem',
  mint: 'Mint',
  call: 'Contract interaction',
  deploy: 'Contract deployment'
}
