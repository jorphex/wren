export const alchemyNetwork = (chainId: number) =>
  (({ 8453: 'base-mainnet', 4663: 'robinhood-mainnet' }) as Record<number, string | undefined>)[chainId]

export const ALCHEMY_DISCOVERY_ERRORS = [
  'alchemy-disabled',
  'alchemy-key-required',
  'alchemy-key-rejected',
  'alchemy-storage-unavailable',
  'keychain-unavailable',
  'alchemy-rate-limited',
  'alchemy-lookup-expired',
  'alchemy-unavailable'
] as const
