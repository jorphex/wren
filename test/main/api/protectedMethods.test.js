import protectedMethods, {
  passivePermissionMethods,
  requiresStandingCapability
} from '../../../main/api/protectedMethods'

it.each(['eth_accounts', 'eth_coinbase', 'wallet_getAssets', 'wallet_getCapabilities'])(
  'handles passive permission probe %s without opening access UI',
  (method) => {
    expect(protectedMethods).toContain(method)
    expect(passivePermissionMethods).toContain(method)
    expect(requiresStandingCapability(method)).toBe(false)
  }
)

it.each(['wallet_sendCalls', 'wallet_getCallsStatus', 'wallet_showCallsStatus', 'wallet_getCapabilities'])(
  'requires an authorized origin for %s',
  (method) => {
    expect(protectedMethods).toContain(method)
  }
)
