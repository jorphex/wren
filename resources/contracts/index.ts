import { Interface } from 'ethers'
import erc20Abi from '../../main/externalData/balances/erc-20-abi'

export const erc20Interface = new Interface(erc20Abi)

export const sharedTokenCallAbi = [
  'function approve(address approvedAddress,uint256 value)',
  'function transferFrom(address from,address to,uint256 value)'
]

export const sharedTokenInterface = new Interface(sharedTokenCallAbi)
