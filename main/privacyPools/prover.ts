import path from 'node:path'
import { fork } from 'node:child_process'
import type { IGroth16Prover } from '@0xbow/privacy-pools-v2-sdk'

type Job =
  | { method: 'fullProve'; args: Parameters<IGroth16Prover['fullProve']> }
  | { method: 'verify'; args: Parameters<IGroth16Prover['verify']> }

async function prove(job: Job) {
  const { Groth16Prover } = await import('@0xbow/privacy-pools-v2-sdk')
  const prover = new Groth16Prover()
  return job.method === 'fullProve' ? prover.fullProve(...job.args) : prover.verify(...job.args)
}

if (require.main === module && process.send) {
  process.once('disconnect', () => process.exit(1))
  process.once('message', (job: Job) => {
    void prove(job).then(
      (result) => process.send?.({ result }),
      () => process.send?.({ failed: true })
    )
  })
}

export function createPoolProver(signal: AbortSignal): IGroth16Prover {
  const run = <T>(job: Job) =>
    new Promise<T>((resolve, reject) => {
      signal.throwIfAborted()
      // snarkjs starts its own worker threads and needs a Node main thread.
      const worker = fork(path.join(__dirname, 'prover.js'), [], {
        env: { ELECTRON_RUN_AS_NODE: '1', NODE_ENV: 'production', BUNDLE_LOCATION: '' },
        execArgv: [],
        serialization: 'advanced',
        stdio: ['ignore', 'ignore', 'ignore', 'ipc']
      })
      let settled = false
      const fail = () => finish(undefined)
      const timer = setTimeout(fail, 180_000)
      function finish(result: T | undefined) {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal.removeEventListener('abort', fail)
        worker.kill()
        if (result === undefined) reject(new Error('The local proof could not be completed'))
        else resolve(result)
      }
      signal.addEventListener('abort', fail, { once: true })
      worker.once('error', fail)
      worker.once('exit', fail)
      worker.once('message', ({ result }: { result?: T }) => finish(result))
      worker.send(job, (error) => {
        if (error) fail()
      })
    })

  return {
    fullProve: (...args) =>
      run<Awaited<ReturnType<IGroth16Prover['fullProve']>>>({ method: 'fullProve', args }),
    verify: (...args) => run<boolean>({ method: 'verify', args })
  }
}
