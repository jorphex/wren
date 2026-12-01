import { createChainEvidenceRequest } from '../provider/walletCallEvidenceRPC'

export function createAccountActivityRPC(...args: Parameters<typeof createChainEvidenceRequest>) {
  const request = createChainEvidenceRequest(...args)
  // Only Activity's main-process readers can call this transport.
  return (chainId: number, method: string, params: readonly unknown[]) => {
    switch (method) {
      case 'eth_blockNumber':
      case 'eth_getBlockByNumber':
      case 'eth_getBlockReceipts':
      case 'eth_getLogs':
      case 'eth_getTransactionReceipt':
      case 'eth_call':
        return request(chainId, method, params)
      default:
        return Promise.reject(new Error('Invalid Activity RPC method'))
    }
  }
}
