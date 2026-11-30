import { appendFile, mkdir, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'

import type { BalanceRpcRequest, BalanceScanCommand, BalanceWorkerDiagnostic } from './protocol'

export type BalanceWorkerStopReason =
  'bootstrap-timeout' | 'missed-heartbeats' | 'disconnect' | 'error' | 'shutdown'

type Diagnostic =
  | BalanceWorkerDiagnostic
  | { type: 'worker-started' | 'worker-ready'; elapsedMs: number }
  | { type: 'worker-stopping'; reason: BalanceWorkerStopReason }
  | {
      type: 'worker-closed'
      reason: BalanceWorkerStopReason | 'exit'
      code: number | null
      signal: string | null
    }
  | { type: 'heartbeat-check'; elapsedMs: number; unanswered: number }
  | { type: 'heartbeat-reply'; sinceCheckMs: number; unanswered: number }
  | { type: 'rpc-parent-timeout'; id: number; method: BalanceRpcRequest['method']; elapsedMs: number }
  | { type: 'scan-dispatched'; command: BalanceScanCommand }

const MAX_LOG_BYTES = 256 * 1024
const MAX_PENDING_RECORDS = 128
let enqueue: ((line: string) => void) | undefined

export function configureBalanceDiagnostics(userDataPath: string) {
  const directory = join(userDataPath, 'logs')
  const file = join(directory, 'balance-worker.ndjson')
  const pending: string[] = []
  let flushing = false

  async function flush() {
    flushing = true
    while (pending.length) {
      const batch = pending.splice(0).join('')
      try {
        await mkdir(directory, { recursive: true, mode: 0o700 })
        const size = await stat(file).then(
          (info) => info.size,
          (error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return 0
            throw error
          }
        )
        if (size + Buffer.byteLength(batch) > MAX_LOG_BYTES) {
          await rename(file, join(directory, 'balance-worker.old.ndjson'))
        }
        await appendFile(file, batch, { mode: 0o600 })
      } catch {
        // Profile logging is best effort and must leave worker recovery running.
      }
    }
    flushing = false
  }

  enqueue = (line) => {
    // Keep the newest observations if disk writes fall behind.
    if (pending.length === MAX_PENDING_RECORDS) pending.shift()
    pending.push(line)
    if (!flushing) void flush()
  }
}

export function recordBalanceDiagnostic(pid: number | undefined, event: Diagnostic) {
  enqueue?.(JSON.stringify({ at: new Date().toISOString(), pid: pid ?? null, ...event }) + '\n')
}
