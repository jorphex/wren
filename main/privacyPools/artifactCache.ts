import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { DEFAULT_CIRCUIT_MANIFEST, InMemoryCacheStore, type ICacheStore } from '@0xbow/privacy-pools-v2-sdk'

export function createCircuitCache(profileDirectory: string): ICacheStore {
  const memory = new InMemoryCacheStore()
  const directory = path.join(profileDirectory, 'privacy-pools', 'circuits')
  const recovery = DEFAULT_CIRCUIT_MANIFEST['ragequit']
  if (!recovery) throw new Error('Missing Privacy Pools recovery circuit manifest')
  const digests = new Map([
    [recovery.wasm, recovery.wasmSha256],
    [recovery.provingKey, recovery.provingKeySha256],
    [recovery.verificationKey, recovery.verificationKeySha256]
  ])

  return {
    async get(cid) {
      const cached = await memory.get(cid)
      const digest = digests.get(cid)
      if (cached || !digest) return cached
      const bytes = await readFile(path.join(directory, cid)).catch(() => null)
      if (!bytes || createHash('sha256').update(bytes).digest('hex') !== digest) return null
      await memory.set(cid, bytes)
      return bytes
    },
    async set(cid, value) {
      await memory.set(cid, value)
      if (!digests.get(cid)) return
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const file = path.join(directory, cid)
      const temporary = `${file}.${randomUUID()}.tmp`
      try {
        await writeFile(temporary, value, { mode: 0o600, flag: 'wx' })
        await rename(temporary, file)
      } finally {
        await unlink(temporary).catch(() => {})
      }
    }
  }
}
