import { z } from 'zod'

import { MAX_OBSERVED_TOKEN_APPROVALS, TOKEN_APPROVAL_RETENTION_MS } from './tokenApprovalsLimits'
export {
  MAX_OBSERVED_TOKEN_APPROVALS,
  MAX_TOKEN_APPROVAL_REFRESH,
  TOKEN_APPROVAL_RETENTION_MS
} from './tokenApprovalsLimits'
const Address = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/u)
  .transform((value) => value.toLowerCase())

const Uint256 = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,77})$/u)
  .refine((value) => value.length < 78 || value <= ((1n << 256n) - 1n).toString())

const ApprovalObservation = z
  .object({
    id: z.string().regex(/^[0-9a-f]{64}$/u),
    account: Address,
    chainId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    token: Address,
    spender: Address,
    transactionHash: z.string().regex(/^0x[0-9a-f]{64}$/u),
    submittedTransactionHash: z
      .string()
      .regex(/^0x[0-9a-f]{64}$/u)
      .optional(),
    kind: z.enum(['nft-token', 'nft-operator', 'permit2']).optional(),
    tokenId: Uint256.optional(),
    observedAt: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
  })
  .strict()

const validKind = ({ kind, tokenId }: { kind?: string | undefined; tokenId?: string | undefined }) =>
  (kind === 'nft-token') === (tokenId !== undefined)
export const TokenApprovalObservationSchema = ApprovalObservation.refine(validKind)
export type TokenApprovalObservation = z.infer<typeof TokenApprovalObservationSchema>

const VisibleObservation = ApprovalObservation.omit({
  transactionHash: true,
  submittedTransactionHash: true
})
export const TokenApprovalViewSchema = z
  .discriminatedUnion('status', [
    VisibleObservation.extend({
      status: z.literal('current'),
      amount: Uint256,
      permit2: z
        .object({
          expiration: z
            .number()
            .int()
            .nonnegative()
            .max(2 ** 48 - 1),
          expired: z.boolean(),
          availableAmount: Uint256
        })
        .strict()
        .optional(),
      checkedAt: z.number().int().nonnegative()
    }),
    VisibleObservation.extend({ status: z.enum(['unchecked', 'unavailable', 'network-off']) })
  ])
  .refine(
    (entry) =>
      validKind(entry) &&
      (entry.status !== 'current' || (entry.kind === 'permit2') === (entry.permit2 !== undefined))
  )
export type TokenApprovalView = z.infer<typeof TokenApprovalViewSchema>

export const pruneObservedTokenApprovals = (input: unknown, now = Date.now()): TokenApprovalObservation[] => {
  if (!Array.isArray(input)) return []
  const records = input
    .slice(0, MAX_OBSERVED_TOKEN_APPROVALS * 4)
    .flatMap((value) => {
      const parsed = TokenApprovalObservationSchema.safeParse(value)
      return parsed.success &&
        parsed.data.observedAt <= now &&
        now - parsed.data.observedAt < TOKEN_APPROVAL_RETENTION_MS
        ? [parsed.data]
        : []
    })
    .sort((left, right) => right.observedAt - left.observedAt)
  const ids = new Set<string>()
  return records
    .filter(({ id }) => {
      if (ids.has(id)) return false
      ids.add(id)
      return true
    })
    .slice(0, MAX_OBSERVED_TOKEN_APPROVALS)
}
