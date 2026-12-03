import type { DeploymentAddresses, RelayerInfo, YieldDeployment } from '@0xbow/privacy-pools-v2-sdk'
import {
  privacyPoolAssets,
  type PrivacyPoolAsset,
  type PrivacyPoolChain
} from '../../resources/domain/privacyPools'
import { privacyPoolUsdcAddresses } from '../../resources/domain/privacyPoolAmounts'
import { privacyPoolKeystore, privacyPoolRouters } from '../../resources/domain/privacyPoolContracts'

export const nativeAsset = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
export const poolContracts = {
  poolAddress: '0x0Eb42804BF897662aF851370eaeAdcDBEC1b97ed',
  entrypointAddress: '0xca1e072236D231130059eeA6Bfceb7F4e9a1F0C3',
  keystoreAddress: privacyPoolKeystore,
  aspRegistryAddress: '0x259C0BEa1d783c202509BD3b2688d23b8AEf58B0',
  relaySwapsAddress: '0xd0395c08DD8eA7671a7A65bDca8E473e8E8260a8'
} satisfies DeploymentAddresses

export const aspUrl = 'https://api-v2.0xbow.io'
export const circuitGateways = ['https://gateway.pinata.cloud/ipfs', 'https://ipfs.io/ipfs']
export const relayerUrl = 'https://relayer-v2-prod-149184580131.us-east1.run.app'
export const deploymentBlock = { 1: 25884228, 8453: 52800000 } satisfies Record<PrivacyPoolChain, number>

type YieldRoute = {
  underlying: `0x${string}`
  share: `0x${string}`
  router: `0x${string}`
  zap: `0x${string}`
}

export const yieldRoutes = {
  1: {
    ETH: {
      underlying: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
      share: '0x66051920D25af4E3596A8a46309F4D045F9D83B7',
      router: privacyPoolRouters[1].ETH,
      zap: '0x33c1eEf370bBb447414156CFc4fDABD434776EAf'
    },
    USDC: {
      underlying: privacyPoolUsdcAddresses[1],
      share: '0xC246aFb23482fF9596E9cee5f1f678eFe0EB1ad6',
      router: privacyPoolRouters[1].USDC,
      zap: '0x9Ea986BcDF6784D85B518b15bEEE1E65b585817B'
    }
  },
  8453: {
    ETH: {
      underlying: '0x4200000000000000000000000000000000000006',
      share: '0x319aBEE703b5f6c3dB9c2f126475ef49B20Fdd49',
      router: privacyPoolRouters[8453].ETH,
      zap: '0x6C17bE9c864254CA4b2d36223f31AdE94B4d64c2'
    },
    USDC: {
      underlying: privacyPoolUsdcAddresses[8453],
      share: '0x4a5B11c3898367664D94B43bE1DcEA163BB1D094',
      router: privacyPoolRouters[8453].USDC,
      zap: '0x34F9F5c4788a60eae7A8901d83E0bbe56Ab43251'
    }
  }
} as const satisfies Record<PrivacyPoolChain, Record<PrivacyPoolAsset, YieldRoute>>

export const nativeRelayer = (chainId: PrivacyPoolChain): RelayerInfo => ({
  chainId,
  chainType: 'evm',
  status: 'active',
  name: 'Privacy Pools',
  url: relayerUrl,
  address: '0x9e2f1B234953F46c6091636290E9035618EA3C07',
  processorAddress: '0x01a8Fa4dbb60187aD8d3c3d08E7Fb8C14198A461'
})

export const yieldDeployments = (chainId: PrivacyPoolChain): YieldDeployment[] =>
  privacyPoolAssets.map((asset) => {
    const { share, router, zap, underlying } = yieldRoutes[chainId][asset]
    return {
      ppUSDC: share,
      ppRouter: router,
      zap,
      underlying,
      nativeMode: asset === 'ETH',
      ppUSDCDecimals: 18,
      underlyingDecimals: asset === 'ETH' ? 18 : 6,
      underlyingSymbol: asset === 'ETH' ? 'WETH' : 'USDC'
    }
  })
