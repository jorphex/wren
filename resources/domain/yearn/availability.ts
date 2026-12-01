import type { YearnWorkflow } from '.'

export const YEARN_CHAIN_IDS = [1, 8453] as const

export const yearnWorkflowNeedsAttention = (workflow: YearnWorkflow) => {
  if (workflow.status === 'complete') return false
  if (workflow.status !== 'canceled' || workflow.cleanupRecovery) return true
  return (
    [...workflow.steps]
      .reverse()
      .find(({ kind, status }) => ['approve', 'revoke'].includes(kind) && status === 'confirmed')?.kind ===
    'approve'
  )
}
