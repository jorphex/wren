import { z } from 'zod'

const Height = z.number().int().nonnegative()
export const HistoryRequestSchema = z
  .object({
    account: z.string().regex(/^0x[0-9a-fA-F]{40}$/u),
    chainId: z.number().int().positive(),
    before: Height.optional()
  })
  .strict()
export const ApprovalHistoryRequestSchema = HistoryRequestSchema.extend({
  token: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/u)
    .optional()
})

export const HistoryResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.enum(['complete', 'partial']),
    from: Height,
    to: Height,
    blocks: Height,
    matches: Height
  }),
  z.object({ status: z.enum(['unavailable', 'busy', 'cleared']) })
])
export type HistoryResult = z.infer<typeof HistoryResultSchema>
export type HistoryRequest = z.infer<typeof HistoryRequestSchema>
export type ApprovalHistoryRequest = z.infer<typeof ApprovalHistoryRequestSchema>
