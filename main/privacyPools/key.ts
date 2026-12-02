import { SignTypedDataVersion, TypedDataUtils } from '@metamask/eth-sig-util'
import { ZeroAddress, getAddress, keccak256, toUtf8Bytes } from 'ethers'
import { parseTypedMessage, type TypedMessage } from '../../resources/domain/typedData'

// The pinned v2 SDK uses this exact identifier to recover existing shielded funds.
export const privacyPoolsAppIdentifier = 'TODO-privacy-pools-v2'

export function poolKeyPayload(account: string) {
  const addressHash = keccak256(getAddress(account))
  const data = {
    primaryType: 'SecretDerivation',
    domain: {
      name: 'Standardized Secret Derivation',
      version: '1',
      verifyingContract: ZeroAddress,
      salt: keccak256(toUtf8Bytes(privacyPoolsAppIdentifier))
    },
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'verifyingContract', type: 'address' },
        { name: 'salt', type: 'bytes32' }
      ],
      SecretDerivation: [
        { name: 'purpose', type: 'string' },
        { name: 'addressHash', type: 'bytes32' }
      ]
    },
    message: {
      purpose:
        'This signature is used to deterministically derive application-specific secrets from your master seed. It is not a transaction and will not cost any gas.',
      addressHash
    }
  }
  return data
}

export function isPoolKeyPayload(account: string, typedMessage: TypedMessage) {
  const { data, version } = typedMessage
  if (Array.isArray(data) || data.primaryType !== 'SecretDerivation') return false
  if (version !== SignTypedDataVersion.V3 && version !== SignTypedDataVersion.V4) return false
  const expected = parseTypedMessage(poolKeyPayload(account), SignTypedDataVersion.V4).data
  return (
    !Array.isArray(expected) &&
    TypedDataUtils.eip712Hash(data, version).equals(
      TypedDataUtils.eip712Hash(expected, SignTypedDataVersion.V4)
    )
  )
}
