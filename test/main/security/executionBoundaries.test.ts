import { readFileSync } from 'node:fs'
import path from 'node:path'

describe('execution boundary contracts', () => {
  const pkg = JSON.parse(readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
  }
  const allDeps = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) })

  it('does not bundle KZG / EIP-4844 blob-signing dependencies', () => {
    const kzgDeps = allDeps.filter((dep) => /kzg/i.test(dep))
    expect(kzgDeps).toEqual([])
  })

  it('does not include upstream Frame telemetry or Pylon runtime dependencies', () => {
    const forbidden = allDeps.filter((dep) => /^@sentry\/|^@framelabs\/(pylon-client|logger)$/u.test(dep))
    expect(forbidden).toEqual([])
  })
})
