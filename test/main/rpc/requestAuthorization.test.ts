import {
  enforceRequestOriginAuthorization,
  isCurrentPreAccessSwitchOriginAuthorized,
  isCurrentRequestOriginAuthorized,
  isRequestOriginAuthorized
} from '../../../main/rpc/requestAuthorization'
import { createAccountPermission } from '../../../main/provider/permissions'
import {
  FRAME_SEND_ORIGIN,
  WREN_DEPLOY_ORIGIN,
  WREN_PRIVACY_POOLS_ORIGIN,
  originIdForInvoker
} from '../../../resources/domain/origin'
import { generatePeerAuthKeyPair, peerAuthClientBundleFingerprint } from '../../../main/api/peerAuth'

const origin = 'https://alpha.example'
const account = '0x0000000000000000000000000000000000000001'
const originId = originIdForInvoker(origin, { provenance: 'direct' })
const request = {
  type: 'transaction',
  origin: originId,
  account,
  data: { chainId: '0x1' },
  payload: { method: 'eth_sendTransaction' }
}
const deploymentRequest = {
  ...request,
  origin: originIdForInvoker(WREN_DEPLOY_ORIGIN, { provenance: 'managed' }),
  deployment: { chainId: '0x1' }
}
const permission = createAccountPermission({ account, chains: [1], handlerId: originId, origin })
const directPrincipalState = {
  origins: {
    [originId]: {
      chain: { id: 1, type: 'ethereum' as const },
      name: origin,
      provenance: 'direct' as const,
      sessionOnly: false,
      session: { requests: 1, startedAt: 1, lastUpdatedAt: 1 }
    }
  },
  extensionCredentials: {},
  nativePeerCredentials: {}
}

it('does not authorize a different origin with the same account permission set', () => {
  expect(
    isRequestOriginAuthorized(
      { ...request, origin: originIdForInvoker('https://other.example', { provenance: 'direct' }) },
      { [originId]: permission }
    )
  ).toBe(false)
})

it.each(['frame-internal', 'frame-extension'])(
  'requires account authorization before %s can request signing',
  (trustedOrigin) => {
    expect(
      isRequestOriginAuthorized(
        {
          ...request,
          origin: originIdForInvoker(trustedOrigin, { provenance: 'direct' })
        },
        {}
      )
    ).toBe(false)
  }
)

it('allows an access request to establish permission', () => {
  expect(isRequestOriginAuthorized({ type: 'access', origin: request.origin }, {})).toBe(true)
})

it('authorizes only the verified unlock and supported transactions from the managed Privacy Pools origin', () => {
  const poolOrigin = originIdForInvoker(WREN_PRIVACY_POOLS_ORIGIN, { provenance: 'managed' })
  const state = {
    ...directPrincipalState,
    origins: {
      [poolOrigin]: {
        ...directPrincipalState.origins[originId],
        name: WREN_PRIVACY_POOLS_ORIGIN,
        provenance: 'managed'
      }
    }
  }
  const unlock = {
    type: 'signTypedData',
    origin: poolOrigin,
    account,
    context: { privacyPoolsKey: true as const, requestChainId: 8453 },
    payload: { method: 'eth_signTypedData_v4' }
  }
  const shield = { ...request, origin: poolOrigin }
  for (const review of [unlock, shield]) {
    expect(isRequestOriginAuthorized(review, {})).toBe(true)
    expect(isCurrentRequestOriginAuthorized(review, {}, state)).toBe(true)
    expect(isCurrentRequestOriginAuthorized(review, {}, directPrincipalState)).toBe(false)
  }
  for (const review of [
    { ...unlock, origin: originId },
    { ...unlock, context: { requestChainId: 8453 } },
    { ...shield, data: { chainId: '0xa' } }
  ]) {
    expect(isRequestOriginAuthorized(review, {})).toBe(false)
    expect(isCurrentRequestOriginAuthorized(review, {}, state)).toBe(false)
  }
})

it('authorizes permissionless network consent only for the exact current external principal', () => {
  const switchRequest = {
    type: 'switchChain',
    origin: originId,
    account,
    payload: { method: 'wallet_switchEthereumChain' }
  }

  expect(isRequestOriginAuthorized(switchRequest, {})).toBe(true)
  expect(isCurrentPreAccessSwitchOriginAuthorized(switchRequest, directPrincipalState)).toBe(true)
  expect(
    isCurrentPreAccessSwitchOriginAuthorized(
      { ...switchRequest, payload: { method: 'eth_requestAccounts' } },
      directPrincipalState
    )
  ).toBe(false)
  expect(
    isCurrentPreAccessSwitchOriginAuthorized(
      { ...switchRequest, origin: originIdForInvoker('https://other.example', { provenance: 'direct' }) },
      directPrincipalState
    )
  ).toBe(false)
})

it('binds Companion network consent to its live credential and canonical page origin', () => {
  const control = generatePeerAuthKeyPair()
  const page = generatePeerAuthKeyPair()
  const publicKeys = { control: control.publicKey, page: page.publicKey }
  const sourceId = peerAuthClientBundleFingerprint(publicKeys)
  const companionOrigin = 'https://basescan.org'
  const companionOriginId = originIdForInvoker(companionOrigin, {
    provenance: 'companion',
    sourceId
  })
  const principal = {
    chain: { id: 1, type: 'ethereum' as const },
    name: companionOrigin,
    provenance: 'companion' as const,
    sourceId,
    sessionOnly: false,
    session: { requests: 1, startedAt: 1, lastUpdatedAt: 1 }
  }
  const credential = {
    protocolVersion: 3 as const,
    installationId: '11111111-1111-4111-8111-111111111111',
    publicKeys,
    fingerprint: sourceId,
    pairedAt: 1
  }
  const switchRequest = {
    type: 'switchChain',
    origin: companionOriginId,
    account,
    payload: { method: 'wallet_switchEthereumChain' }
  }
  const state = {
    origins: { [companionOriginId]: principal },
    extensionCredentials: { [sourceId]: credential },
    nativePeerCredentials: {}
  }

  expect(isCurrentPreAccessSwitchOriginAuthorized(switchRequest, state)).toBe(true)
  expect(
    isCurrentPreAccessSwitchOriginAuthorized(switchRequest, { ...state, extensionCredentials: {} })
  ).toBe(false)
  expect(
    isCurrentPreAccessSwitchOriginAuthorized(switchRequest, {
      ...state,
      origins: { [companionOriginId]: { ...principal, sourceId: 'B'.repeat(43) } }
    })
  ).toBe(false)
  expect(
    isCurrentPreAccessSwitchOriginAuthorized(switchRequest, {
      ...state,
      origins: { [companionOriginId]: { ...principal, name: 'https://basescan.org/path' } }
    })
  ).toBe(false)
})

it('allows the exact application-owned Send surface without a persisted external grant', () => {
  expect(
    isRequestOriginAuthorized(
      {
        ...request,
        origin: originIdForInvoker(FRAME_SEND_ORIGIN, { provenance: 'managed' })
      },
      {}
    )
  ).toBe(true)
})

it('allows only an evidence-bound deployment operation through the managed Deploy surface', () => {
  expect(isRequestOriginAuthorized(deploymentRequest, {})).toBe(true)
  expect(isRequestOriginAuthorized({ ...deploymentRequest, deployment: undefined }, {})).toBe(false)
  expect(isRequestOriginAuthorized({ ...deploymentRequest, type: 'message' }, {})).toBe(false)
  expect(isRequestOriginAuthorized({ ...deploymentRequest, payload: { method: 'personal_sign' } }, {})).toBe(
    false
  )
  expect(isRequestOriginAuthorized({ ...deploymentRequest, data: { chainId: '0x2' } }, {})).toBe(false)
})

it('does not grant local authorization to another managed-origin-shaped identity', () => {
  expect(
    isRequestOriginAuthorized(
      {
        ...request,
        origin: originIdForInvoker('http://other.wren.localhost:8421', { provenance: 'managed' })
      },
      {}
    )
  ).toBe(false)
})

it.each([FRAME_SEND_ORIGIN, WREN_DEPLOY_ORIGIN])(
  'revalidates the exact current managed principal for %s at the final signer boundary',
  (managedOrigin) => {
    const managedId = originIdForInvoker(managedOrigin, { provenance: 'managed' })
    const principal = {
      chain: { id: 1, type: 'ethereum' as const },
      name: managedOrigin,
      provenance: 'managed' as const,
      sessionOnly: false,
      session: { requests: 1, startedAt: 1, lastUpdatedAt: 1 }
    }
    const state = {
      origins: { [managedId]: principal },
      extensionCredentials: {},
      nativePeerCredentials: {}
    }
    const managedRequest = {
      ...request,
      origin: managedId,
      ...(managedOrigin === WREN_DEPLOY_ORIGIN ? { deployment: { chainId: '0x1' } } : {})
    }

    expect(isCurrentRequestOriginAuthorized(managedRequest, {}, state)).toBe(true)
    if (managedOrigin === WREN_DEPLOY_ORIGIN) {
      expect(isCurrentRequestOriginAuthorized({ ...managedRequest, deployment: undefined }, {}, state)).toBe(
        false
      )
      expect(
        isCurrentRequestOriginAuthorized(
          managedRequest,
          {},
          {
            ...state,
            origins: { [managedId]: { ...principal, chain: { id: 2, type: 'ethereum' as const } } }
          }
        )
      ).toBe(false)
    }
    expect(
      isCurrentRequestOriginAuthorized(
        managedRequest,
        {},
        {
          ...state,
          origins: { [managedId]: { ...principal, name: 'http://forged.wren.localhost:8421' } }
        }
      )
    ).toBe(false)
    expect(
      isCurrentRequestOriginAuthorized(
        managedRequest,
        {},
        {
          ...state,
          origins: { [managedId]: { ...principal, provenance: 'direct' as const } }
        }
      )
    ).toBe(false)
    expect(
      isCurrentRequestOriginAuthorized(
        managedRequest,
        {},
        {
          ...state,
          origins: { [managedId]: { ...principal, sourceId: 'forged-source' } }
        }
      )
    ).toBe(false)
  }
)

it('keeps a locally-created cancel recoverable after its original dapp is disconnected', () => {
  const cancel = {
    ...request,
    replacement: { kind: 'cancel' }
  }

  expect(isRequestOriginAuthorized(cancel, {})).toBe(true)
  expect(
    isCurrentRequestOriginAuthorized(
      cancel,
      {},
      {
        origins: {},
        extensionCredentials: {},
        nativePeerCredentials: {}
      }
    )
  ).toBe(true)
})

it('does not exempt speed-ups or non-transaction requests from origin authorization', () => {
  expect(isRequestOriginAuthorized({ ...request, replacement: { kind: 'speed' } }, {})).toBe(false)
  expect(
    isRequestOriginAuthorized({ ...request, type: 'message', replacement: { kind: 'cancel' } }, {})
  ).toBe(false)
})

it('revalidates the exact direct principal and permission at the final signer boundary', () => {
  expect(isCurrentRequestOriginAuthorized(request, { [originId]: permission }, directPrincipalState)).toBe(
    true
  )
  expect(isCurrentRequestOriginAuthorized(request, {}, directPrincipalState)).toBe(false)
  expect(
    isCurrentRequestOriginAuthorized(
      request,
      { [originId]: permission },
      {
        ...directPrincipalState,
        origins: {
          [originId]: { ...directPrincipalState.origins[originId], name: 'https://forged.example' }
        }
      }
    )
  ).toBe(false)
})

it('rejects a stale source-bound permission when its credential is absent', () => {
  const sourceId = 'A'.repeat(43)
  const companionOriginId = originIdForInvoker(origin, { provenance: 'companion', sourceId })
  const companionPermission = createAccountPermission({
    account,
    chains: [1],
    handlerId: companionOriginId,
    origin
  })
  expect(
    isCurrentRequestOriginAuthorized(
      { ...request, origin: companionOriginId },
      { [companionOriginId]: companionPermission },
      {
        origins: {
          [companionOriginId]: {
            chain: { id: 1, type: 'ethereum' },
            name: origin,
            provenance: 'companion',
            sourceId,
            sessionOnly: false,
            session: { requests: 1, startedAt: 1, lastUpdatedAt: 1 }
          }
        },
        extensionCredentials: {},
        nativePeerCredentials: {}
      }
    )
  ).toBe(false)
})

it('rejects an unauthorized approval against its stored account and handler', () => {
  const reject = jest.fn()
  const approvalRequest = {
    ...request,
    account,
    handlerId: 'request-id'
  }

  const error = enforceRequestOriginAuthorization(approvalRequest, {}, reject)

  expect(reject).toHaveBeenCalledWith(approvalRequest.account, approvalRequest.handlerId, {
    code: 4100,
    message: 'Request origin is no longer authorized'
  })
  expect(error).toMatchObject({ code: 4100, message: 'Request origin is no longer authorized' })
})
