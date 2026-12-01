import { z } from 'zod'
import { externalServices } from '../../../../resources/domain/externalServices'

export const ExternalServiceSchema = z.enum(externalServices)
export const ExternalServicesSchema = z.object({
  enabled: z.boolean().default(true),
  choices: z.partialRecord(ExternalServiceSchema, z.boolean()).default({})
})
