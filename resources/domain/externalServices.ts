export const externalServices = [
  'prices',
  'artwork',
  'contractLookups',
  'earn',
  'privacyPools',
  'ipfs',
  'offchainEns',
  'updates',
  'alchemy',
  'verification'
] as const

export type ExternalService = (typeof externalServices)[number]
export type ExternalServices = { enabled: boolean; choices: Partial<Record<ExternalService, boolean>> }

export function externalServiceEnabled(settings: ExternalServices | undefined, service: ExternalService) {
  return settings?.enabled !== false && settings?.choices?.[service] !== false
}
