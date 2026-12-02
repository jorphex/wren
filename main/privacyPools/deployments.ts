import type { DeploymentAddresses, RelayerInfo, YieldDeployment } from '@0xbow/privacy-pools-v2-sdk'
import type { PrivacyPoolChain } from '../../resources/domain/privacyPools'

export const nativeAsset = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
export const poolContracts = {
  poolAddress: '0x0Eb42804BF897662aF851370eaeAdcDBEC1b97ed',
  entrypointAddress: '0xca1e072236D231130059eeA6Bfceb7F4e9a1F0C3',
  keystoreAddress: '0x6E463391c79b7e1A88eF26E0B023f9A6C9938a71',
  aspRegistryAddress: '0x259C0BEa1d783c202509BD3b2688d23b8AEf58B0',
  relaySwapsAddress: '0xd0395c08DD8eA7671a7A65bDca8E473e8E8260a8'
} satisfies DeploymentAddresses

export const aspUrl = 'https://api-v2.0xbow.io'
export const circuitGateways = ['https://gateway.pinata.cloud/ipfs', 'https://ipfs.io/ipfs']
export const relayerUrl = 'https://relayer-v2-prod-149184580131.us-east1.run.app'
export const deploymentBlock = { 1: 25884228, 8453: 52800000 } satisfies Record<PrivacyPoolChain, number>

export const usdcDeployments = {
  1: {
    underlying: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    ppUSDC: '0xC246aFb23482fF9596E9cee5f1f678eFe0EB1ad6',
    ppRouter: '0xe76E793d776c1e207aD7a7fa7C57d27420d85110',
    zap: '0x9Ea986BcDF6784D85B518b15bEEE1E65b585817B'
  },
  8453: {
    underlying: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    ppUSDC: '0x4a5B11c3898367664D94B43bE1DcEA163BB1D094',
    ppRouter: '0xaaE55aFcF94c1604C5713CD19510c5140e8Afa0e',
    zap: '0x34F9F5c4788a60eae7A8901d83E0bbe56Ab43251'
  }
} as const

export const nativeRelayer = (chainId: PrivacyPoolChain): RelayerInfo => ({
  chainId,
  chainType: 'evm',
  status: 'active',
  name: 'Privacy Pools',
  url: relayerUrl,
  address: '0x9e2f1B234953F46c6091636290E9035618EA3C07',
  processorAddress: '0x01a8Fa4dbb60187aD8d3c3d08E7Fb8C14198A461'
})

export const yieldDeployment = (chainId: PrivacyPoolChain): YieldDeployment => ({
  ...usdcDeployments[chainId],
  ppUSDCDecimals: 18,
  underlyingDecimals: 6,
  underlyingSymbol: 'USDC'
})
