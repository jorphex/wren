import { z } from 'zod'

export const PrivacyPoolChainSchema = z.union([z.literal(1), z.literal(8453)])
export const privacyPoolChainNames = { 1: 'Ethereum', 8453: 'Base' } as const
export const privacyPoolAssets = ['ETH', 'USDC'] as const
export const PrivacyPoolAssetSchema = z.enum(privacyPoolAssets)
export type PrivacyPoolChain = z.infer<typeof PrivacyPoolChainSchema>
export type PrivacyPoolAsset = z.infer<typeof PrivacyPoolAssetSchema>

export const PrivacyPoolAddressSchema = z.string().regex(/^0x[\da-f]{40}$/i)
export const PrivacyPoolAmountSchema = z
  .string()
  .max(40)
  .regex(/^(?:\d+(?:\.\d*)?|\.\d+)$/)
const id = z.uuid()
const scope = { chainId: PrivacyPoolChainSchema, account: PrivacyPoolAddressSchema }
export const PrivacyPoolScopeSchema = z.strictObject(scope)
export const PrivacyPoolShieldScopeSchema = PrivacyPoolScopeSchema.extend({ asset: PrivacyPoolAssetSchema })
export const PrivacyPoolShieldInfoSchema = z.strictObject({
  balance: PrivacyPoolAmountSchema,
  minimum: PrivacyPoolAmountSchema.nullable(),
  suggestedMaximum: PrivacyPoolAmountSchema.nullable(),
  setupApprovals: z.number().int().min(0).max(2),
  hasGasBalance: z.boolean()
})
export type PrivacyPoolShieldInfo = z.infer<typeof PrivacyPoolShieldInfoSchema>
export const PrivacyPoolShieldMaximumSchema = PrivacyPoolShieldInfoSchema.pick({
  balance: true,
  minimum: true,
  setupApprovals: true
})
export type PrivacyPoolShieldMaximumInput = z.infer<typeof PrivacyPoolShieldMaximumSchema>
export type PrivacyPoolShieldStage = 'setup' | 'preparing' | 'token-approval' | 'deposit' | 'confirming'
export type PrivacyPoolReceipt = {
  blockNumber: string
  confirmations?: number
  gasUsed?: string
  effectiveGasPrice?: string
  l1Fee?: string
}
export type PrivacyPoolPaymentProgress = {
  phase: 'confirming' | 'updating-balance' | 'confirmed'
  hash: `0x${string}`
  receipt?: PrivacyPoolReceipt
}

export const PrivacyPoolActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ ...scope, action: z.enum(['open', 'refresh', 'lock', 'retry']) }),
  z.strictObject({
    ...scope,
    action: z.literal('shield'),
    asset: PrivacyPoolAssetSchema,
    amount: PrivacyPoolAmountSchema
  }),
  z.strictObject({
    ...scope,
    action: z.literal('quote'),
    purpose: z.enum(['send', 'unshield']),
    asset: PrivacyPoolAssetSchema,
    amount: PrivacyPoolAmountSchema,
    recipient: PrivacyPoolAddressSchema,
    addFeeOnTop: z.boolean().optional(),
    useMax: z.literal(true).optional()
  }),
  z.strictObject({ ...scope, action: z.literal('confirm'), quoteId: id }),
  z.strictObject({ ...scope, action: z.literal('recover'), noteId: id }),
  z.strictObject({
    ...scope,
    action: z.literal('redeem'),
    asset: PrivacyPoolAssetSchema,
    mode: z.enum(['underlying', 'aToken'])
  })
])
export type PrivacyPoolAction = z.infer<typeof PrivacyPoolActionSchema>

export const PrivacyPoolViewSchema = z.strictObject({
  supported: z.boolean(),
  unlocked: z.boolean(),
  synced: z.boolean(),
  balances: z.array(
    z.strictObject({
      asset: PrivacyPoolAssetSchema,
      screened: PrivacyPoolAmountSchema,
      availableInOnePayment: PrivacyPoolAmountSchema.nullable(),
      pending: PrivacyPoolAmountSchema,
      rejected: PrivacyPoolAmountSchema
    })
  ),
  recoverable: z.array(
    z.strictObject({
      id,
      asset: PrivacyPoolAssetSchema,
      amount: PrivacyPoolAmountSchema,
      returnsShares: z.boolean(),
      createdAt: z.number().int().positive().nullable(),
      reference: z.string().regex(/^[\da-f]{8}$/i)
    })
  ),
  sharesToRedeem: z.record(PrivacyPoolAssetSchema, PrivacyPoolAmountSchema),
  poolStats: z.array(
    z.strictObject({
      asset: PrivacyPoolAssetSchema,
      deposits: z.number().int().nonnegative(),
      balance: PrivacyPoolAmountSchema
    })
  ),
  relay: z.enum(['idle', 'checking', 'finalizing', 'finality-unavailable', 'retry', 'settled', 'unreadable'])
})
export type PrivacyPoolView = z.infer<typeof PrivacyPoolViewSchema>

const PrivacyPoolQuoteSchema = z.strictObject({
  id,
  purpose: z.enum(['send', 'unshield']),
  asset: PrivacyPoolAssetSchema,
  recipient: PrivacyPoolAddressSchema,
  receiveAmount: PrivacyPoolAmountSchema,
  fee: PrivacyPoolAmountSchema,
  total: PrivacyPoolAmountSchema,
  legacyNativeEth: z.boolean(),
  expiresAt: z.number().int().positive(),
  publicLinkRisk: z.boolean()
})
export type PrivacyPoolQuote = z.infer<typeof PrivacyPoolQuoteSchema>

export const PrivacyPoolResultSchema = z.discriminatedUnion('success', [
  z.strictObject({
    success: z.literal(true),
    view: PrivacyPoolViewSchema,
    quote: PrivacyPoolQuoteSchema.optional(),
    hash: z
      .string()
      .regex(/^0x[\da-f]{64}$/i)
      .optional()
  }),
  z.strictObject({
    success: z.literal(false),
    error: z.string().min(1).max(240),
    canceled: z.literal(true).optional()
  })
])
export type PrivacyPoolResult = z.infer<typeof PrivacyPoolResultSchema>
