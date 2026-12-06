import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

const forbidden = {
  'main/accounts/index.ts': ['JSON.stringify(req)'],
  'main/chains/index.js': [
    "log.debug('resetConnection', { priority, status, target })",
    "log.debug('killProvider', { provider })",
    '          secondaryTarget\n        })',
    '          primaryTarget\n        })'
  ],
  'main/provider/index.ts': [
    "'approveRequest', txToLog",
    "'Successfully populated transaction', checkedTransaction",
    'JSON.stringify(tx)',
    "'provider subscribe', { payload }",
    'JSON.stringify(payload)',
    'log.error(err)'
  ],
  'main/signers/ledger/Ledger/index.ts': [
    "'successfully signed message on Ledger: ', message",
    "'successfully signed typed data on Ledger: ', typedMessage.data",
    "'successfully signed transaction on Ledger: ', ledgerTx"
  ],
  'main/signers/trezor/bridge.ts': ["'pairing response entered for device', { deviceId, payload }"]
}

for (const [file, patterns] of Object.entries(forbidden)) {
  const source = await readFile(new URL(`../${file}`, import.meta.url), 'utf8')
  for (const pattern of patterns) {
    if (source.includes(pattern)) throw new Error(`${file} logs sensitive wallet payloads`)
  }
}

const secretLogPattern =
  /\b(?:log|console)\.(?:error|warn|info|debug|verbose|silly|log)\([^)]*\b(?:privateKey|mnemonic|seedPhrase|apikey=)\b/u

async function walkMain(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  let checked = 0
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      checked += await walkMain(full)
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.js')) {
      const source = await readFile(full, 'utf8')
      if (secretLogPattern.test(source)) {
        throw new Error(`${path.relative(process.cwd(), full)} may log sensitive key or API credential data`)
      }
      checked++
    }
  }
  return checked
}

const checkedFiles = await walkMain(new URL('../main', import.meta.url).pathname)

console.log(
  `Verified signing, transaction, pairing, and secret log hygiene across ${checkedFiles} main files`
)
