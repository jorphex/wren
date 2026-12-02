export type RendererRole = 'dash' | 'onboard' | 'tray'
export type BridgeMethod = 'event' | 'invoke' | 'rpc'

export const RENDERER_ROLE_ARGUMENT = '--frame-renderer-role='
export const rendererRoles: readonly RendererRole[] = ['dash', 'onboard', 'tray']

const onboardActions = new Set(['navDash', 'navReplace', 'setKeyboardLayout'])
const onboardEvents = new Set([
  '*:contextmenu',
  'frame:close',
  'frame:max',
  'frame:min',
  'tray:action',
  'tray:openExternal'
])

const dashboardOnlyInvokeChannels = new Set([
  'settings:clearRecentRecipients',
  'settings:setExternalService',
  'yearn:hasPositions',
  'tokens:find',
  'tokens:trackDiscovered',
  'tokens:cancelAlchemy',
  'tokens:alchemyKeyStatus',
  'tokens:saveAlchemyKey',
  'tokens:removeAlchemyKey',
  'contractVerification:credentialStatus',
  'contractVerification:get',
  'contractVerification:inspectArtifact',
  'contractVerification:list',
  'contractVerification:openResult',
  'contractVerification:prepare',
  'contractVerification:publish',
  'contractVerification:publishEtherscan',
  'contractVerification:refresh',
  'contractVerification:removeCredential',
  'contractVerification:reselect',
  'contractVerification:saveCredential',
  'contractVerification:selectArtifact'
])

const trustedWindowInvokeChannels = new Set(['tray:continueContractVerification'])
const trayOnlyInvokeChannels = new Set([
  'activity:clear',
  'activity:details',
  'activity:history',
  'approvals:history',
  'privacyPools:decidePayment'
])

const dashboardOnlyRpcMethods = new Set([
  'createFromKeystore',
  'createFromPhrase',
  'createFromPrivateKey',
  'removeSigner',
  'reloadSigner',
  'reserveGeneratedWallet',
  'beginGeneratedWallet',
  'completeGeneratedWallet',
  'discardGeneratedWallet'
])

export const isRendererRole = (value: unknown): value is RendererRole =>
  typeof value === 'string' && rendererRoles.includes(value as RendererRole)

export const hasRendererCapability = (
  rendererRole: RendererRole | null | undefined,
  method: BridgeMethod,
  args: unknown[]
) => {
  if (!isRendererRole(rendererRole)) return false
  const channel = args[0]
  if (method === 'event' && channel === 'tray:reload') return rendererRole === 'tray'
  if (method === 'event' && channel === 'dash:reload') return rendererRole === 'dash'
  if (method === 'invoke' && typeof channel === 'string') {
    if (
      channel === 'tray:writeClipboard' &&
      typeof args[1] === 'object' &&
      args[1] !== null &&
      'secret' in args[1] &&
      args[1].secret === true
    ) {
      return rendererRole === 'dash'
    }
    if (dashboardOnlyInvokeChannels.has(channel)) return rendererRole === 'dash'
    if (trayOnlyInvokeChannels.has(channel)) return rendererRole === 'tray'
    if (trustedWindowInvokeChannels.has(channel)) {
      return rendererRole === 'dash' || rendererRole === 'tray'
    }
  }
  if (
    method === 'invoke' &&
    typeof channel === 'string' &&
    (channel.startsWith('profile:') ||
      channel.startsWith('signers:') ||
      channel.startsWith('deployment:') ||
      channel.startsWith('inspector:') ||
      channel.startsWith('privacyPools:') ||
      channel.startsWith('send:'))
  ) {
    return rendererRole === 'dash'
  }
  if (method === 'rpc' && typeof channel === 'string' && dashboardOnlyRpcMethods.has(channel)) {
    return rendererRole === 'dash'
  }
  if (rendererRole === 'dash' || rendererRole === 'tray') return true

  if (method === 'rpc') return channel === 'getState'
  if (method === 'invoke') return false

  if (typeof channel !== 'string' || !onboardEvents.has(channel)) return false
  return channel !== 'tray:action' || (typeof args[1] === 'string' && onboardActions.has(args[1]))
}

export const rendererRoleForWindow = (name: string): RendererRole => {
  if (isRendererRole(name)) return name

  throw new Error(`Window "${name}" has no renderer IPC role`)
}
