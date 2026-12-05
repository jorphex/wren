// Reveal details about pending transactions

import log from 'electron-log'
import { loadSigningMetadata, type SigningMetadata } from './signingMetadata'
import EthereumProvider from 'ethereum-provider'
import { addHexPrefix } from '@ethereumjs/util'
import { toBeHex } from 'ethers'

import proxyConnection from '../provider/proxy'
import nebulaApi from '../nebula'

import Erc20Contract from '../contracts/erc20'
import {
  decodeCallData,
  fetchContract as readVerifiedContract,
  suggestCallData,
  ContractSource
} from '../contracts'
import { externalRequestSignal } from '../externalServices'
import ensContracts from '../contracts/deployments/ens'
import erc20 from '../externalData/balances/erc-20-abi'

import type {
  ApproveAction as Erc20Approval,
  TransferAction as Erc20Transfer
} from '../transaction/actions/erc20'
import { updateErc20ApprovalAmount } from '../transaction/actions/erc20'
import type { Action, DecodableContract, EntityType } from '../transaction/actions'
import { recognizeYearnAction } from '../transaction/actions/yearn'
import type { TransactionRequest } from '../accounts'
import { YearnCatalogCacheSchema } from '../../resources/domain/yearn'
import { sharedTokenCallAbi } from '../../resources/contracts'
import store from '../store'

const knownContracts: DecodableContract[] = [...ensContracts]
const fetchContract = (address: Address, chainId: number, codeIdentity?: string) =>
  readVerifiedContract(address, chainId, codeIdentity, externalRequestSignal('contractLookups'))

const erc20Abi = JSON.stringify(erc20)
const sharedTokenAbi = JSON.stringify(sharedTokenCallAbi)

const nebula = nebulaApi()
const provider = new EthereumProvider(proxyConnection)

// This is only the provider fallback; every reveal request below carries an explicit chainId.
provider.setChain('0x1')

type RecognitionContext = {
  contractAddress: string
  chainId: number
  account?: string
  value?: string
  erc20Approval?: boolean
}

async function resolveEntityType(address: string, chainId: number): Promise<EntityType> {
  if (!address || !chainId) return 'unknown'
  try {
    const payload: JSONRPCRequestPayload = {
      method: 'eth_getCode',
      params: [address, 'latest'],
      jsonrpc: '2.0',
      id: 1,
      chainId: addHexPrefix(chainId.toString(16))
    }

    const code = await provider.request(payload)
    const type = code === '0x' || code === '0x0' ? 'external' : 'contract'
    return type
  } catch (e) {
    log.error(e)
    return 'unknown'
  }
}

async function resolveEnsName(address: string): Promise<string> {
  try {
    return (await nebula.ens.reverseLookup([address]))[0] || ''
  } catch (e) {
    log.warn(e)
    return ''
  }
}

async function recogErc20(
  contractAddress: string,
  chainId: number,
  calldata: string,
  erc20Approval: boolean
): Promise<Action<unknown> | undefined> {
  const decoded = Erc20Contract.decodeCallData(calldata)
  if (contractAddress && decoded) {
    if (Erc20Contract.isApproval(decoded) && !erc20Approval) return
    try {
      const contract = new Erc20Contract(contractAddress, chainId)

      const { decimals, name, symbol } = await contract.getTokenData()
      if (Erc20Contract.isApproval(decoded)) {
        if (decimals === undefined || !symbol) return
        const spenderAddress = decoded.args[0].toLowerCase()
        const amount = toBeHex(decoded.args[1])

        const [spenderIdentity, contractIdentity] = await Promise.all([
          surface.identity(spenderAddress, chainId),
          surface.identity(contractAddress, chainId)
        ])

        const data = {
          amount,
          decimals,
          name,
          symbol,
          spender: {
            ...spenderIdentity,
            address: spenderAddress
          },
          contract: {
            address: contractAddress,
            ...contractIdentity
          }
        }

        return {
          id: 'erc20:approve',
          data,
          update: (request, { amount }) =>
            updateErc20ApprovalAmount(request as TransactionRequest, data, amount)
        } as Erc20Approval
      } else if (Erc20Contract.isTransfer(decoded)) {
        const recipient = decoded.args[0].toLowerCase()
        const amount = toBeHex(decoded.args[1])
        const identity = await surface.identity(recipient, chainId)
        return {
          id: 'erc20:transfer',
          data: { recipient: { address: recipient, ...identity }, amount, decimals, name, symbol }
        } as Erc20Transfer
      }
    } catch (e) {
      log.warn(e)
    }
  }

  return undefined
}

function identifyKnownContractActions(
  calldata: string,
  context: RecognitionContext
): Action<unknown> | undefined {
  const knownContract = knownContracts.find(
    (contract) =>
      contract.address.toLowerCase() === context.contractAddress.toLowerCase() &&
      contract.chainId === context.chainId
  )

  if (knownContract) {
    try {
      return knownContract.decode(calldata, context)
    } catch (e) {
      log.warn('Could not decode known contract action', { calldata, context }, e)
    }
  }

  return undefined
}

const surface = {
  signingMetadata: (
    chainId: number,
    targets: { tokens: string[]; spender?: string },
    onToken?: (token: SigningMetadata['tokens'][number]) => void,
    beforeBatch?: (addresses: readonly string[]) => boolean
  ) =>
    loadSigningMetadata(
      chainId,
      targets,
      {
        rpc: (id, method, params) =>
          provider.request({ method, params, chainId: addHexPrefix(id.toString(16)) }),
        fetchContract
      },
      onToken,
      beforeBatch
    ),
  identity: async (address = '', chainId?: number) => {
    // Resolve ens, type and other data about address entities

    const results = await Promise.allSettled([
      chainId ? resolveEntityType(address, chainId) : Promise.resolve(''),
      resolveEnsName(address)
    ])

    const type = results[0].status === 'fulfilled' ? results[0].value : ''
    const ens = results[1].status === 'fulfilled' ? results[1].value : ''
    // External reputation feeds are excluded; identity remains configured-RPC and ENS evidence.
    return { type, ens }
  },
  resolveEntityType,
  decode: async (
    contractAddress = '',
    chainId: number,
    calldata: string,
    codeAddress = contractAddress,
    codeIdentity = ''
  ) => {
    const contractSource = codeIdentity
      ? await fetchContract(codeAddress, chainId, codeIdentity)
      : await fetchContract(codeAddress, chainId)

    if (contractSource) {
      const decodedCall = decodeCallData(calldata, contractSource.abi)

      if (decodedCall) {
        return {
          contractAddress: contractAddress.toLowerCase(),
          ...(codeAddress.toLowerCase() !== contractAddress.toLowerCase()
            ? { codeAddress: codeAddress.toLowerCase() }
            : {}),
          contractName: contractSource.name,
          source: contractSource.source,
          confidence: 'verified-abi' as const,
          ...decodedCall
        }
      }
    }

    const method = suggestCallData(calldata)?.method
    const standardSource: ContractSource =
      method === 'approve' || method === 'transferFrom'
        ? { name: 'Contract', source: 'Shared token ABI', abi: sharedTokenAbi }
        : { name: 'ERC-20', source: 'Standard ERC-20 ABI', abi: erc20Abi }
    const standardDecoded = decodeCallData(calldata, standardSource.abi)
    if (standardDecoded) {
      return {
        contractAddress: contractAddress.toLowerCase(),
        ...(codeAddress.toLowerCase() !== contractAddress.toLowerCase()
          ? { codeAddress: codeAddress.toLowerCase() }
          : {}),
        contractName: standardSource.name,
        source: standardSource.source,
        confidence: 'standard-abi' as const,
        ...standardDecoded
      }
    }

    log.warn('Unable to decode contract call data', {
      delegatedCode: codeAddress.toLowerCase() !== contractAddress.toLowerCase()
    })
    return undefined
  },
  recog: async (calldata: string, context: RecognitionContext) => {
    const cache = YearnCatalogCacheSchema.safeParse(store('main.yearn.catalogCache'))
    const yearnAction = recognizeYearnAction(calldata, {
      ...context,
      ...(cache.success && { vaults: cache.data.vaults })
    })
    // Recognize actions from standard tx types
    const actions = ([] as Action<unknown>[]).concat(
      yearnAction ||
        (await recogErc20(
          context.contractAddress,
          context.chainId,
          calldata,
          context.erc20Approval === true
        )) ||
        [],
      identifyKnownContractActions(calldata, context) || []
    )

    return actions
  }
}

export default surface
