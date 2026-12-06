import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

const workflowsDir = new URL('../.github/workflows/', import.meta.url)
const entries = await readdir(workflowsDir)
const files = entries.filter((name) => name.endsWith('.yml') || name.endsWith('.yaml')).sort()

if (files.length === 0) throw new Error('No GitHub Actions workflow files found')

const usesPattern = /^\s*(?:-\s*)?uses:\s*([^\s#]+)/u
const shaPinPattern = /@[0-9a-f]{40}$/u
const forbiddenPrPermissions = /\b(contents|packages|id-token|attestations):\s*write\b/u

for (const file of files) {
  const source = await readFile(new URL(file, workflowsDir), 'utf8')
  const lines = source.split('\n')

  lines.forEach((line, index) => {
    const match = usesPattern.exec(line)
    if (!match) return
    const target = match[1].replace(/^['"]|['"]$/gu, '')
    if (target.startsWith('./') || target.startsWith('docker://')) return
    if (!shaPinPattern.test(target)) {
      throw new Error(
        `${path.join('.github/workflows', file)}:${index + 1} uses unpinned action ${target}; pin to a 40-char commit SHA`
      )
    }
  })

  const triggersPullRequest = /^\s*pull_request(?:_target)?\s*:/mu.test(source)
  if (triggersPullRequest && forbiddenPrPermissions.test(source)) {
    throw new Error(
      `${path.join('.github/workflows', file)} triggers on pull_request and requests write/release permissions`
    )
  }
}

console.log(`Verified ${files.length} GitHub Actions workflows are SHA-pinned and PR-isolated`)
