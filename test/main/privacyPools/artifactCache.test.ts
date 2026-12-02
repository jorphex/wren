import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createCircuitCache } from '../../../main/privacyPools/artifactCache'

jest.mock('@0xbow/privacy-pools-v2-sdk', () => {
  const { createHash } = jest.requireActual('node:crypto')
  return {
    DEFAULT_CIRCUIT_MANIFEST: {
      ragequit: {
        wasm: 'recovery-wasm',
        wasmSha256: createHash('sha256').update('public proof file').digest('hex')
      }
    },
    InMemoryCacheStore: class {
      private values = new Map<string, Uint8Array>()
      async get(key: string) {
        return this.values.get(key) ?? null
      }
      async set(key: string, value: Uint8Array) {
        this.values.set(key, value)
      }
    }
  }
})

it('reuses a verified recovery file across sessions and replaces a damaged cache entry', async () => {
  const profile = await mkdtemp(path.join(tmpdir(), 'wren-proof-cache-test-'))
  const bytes = Buffer.from('public proof file')
  try {
    const cache = createCircuitCache(profile)
    await cache.set('recovery-wasm', bytes)
    await cache.set('other-circuit', bytes)

    const restored = createCircuitCache(profile)
    expect(await restored.get('recovery-wasm')).toEqual(bytes)
    expect(await restored.get('other-circuit')).toBeNull()
    await writeFile(path.join(profile, 'privacy-pools', 'circuits', 'recovery-wasm'), 'damaged')

    const retry = createCircuitCache(profile)
    expect(await retry.get('recovery-wasm')).toBeNull()
    await retry.set('recovery-wasm', bytes)
    expect(await createCircuitCache(profile).get('recovery-wasm')).toEqual(bytes)
  } finally {
    await rm(profile, { recursive: true, force: true })
  }
})
