import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { mkdir, open, rename, unlink } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import {
  PrivacyPoolAddressSchema,
  PrivacyPoolAmountSchema,
  PrivacyPoolAssetSchema,
  type PrivacyPoolChain
} from '../../resources/domain/privacyPools'

const hex32 = z.string().regex(/^0x[\da-f]{64}$/i)
const reservation = z.strictObject({
  asset: PrivacyPoolAssetSchema,
  purpose: z.enum(['send', 'unshield']),
  amount: PrivacyPoolAmountSchema,
  addFeeOnTop: z.boolean().optional(),
  useMax: z.literal(true).optional(),
  tokenId: PrivacyPoolAddressSchema.optional(),
  recipient: PrivacyPoolAddressSchema,
  commitment: hex32,
  nullifier: hex32,
  expiresAt: z.number().int().positive(),
  hash: hex32.optional(),
  receive: z.string().regex(/^\d{1,78}$/),
  fee: z.string().regex(/^\d{1,78}$/)
})
export type RelayReservation = z.infer<typeof reservation>

const missing = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'

export function createRelayJournal(root: string, chainId: PrivacyPoolChain, account: string, secret: string) {
  const directory = path.join(root, 'privacy-pools')
  const name = `${chainId}-${account.toLowerCase()}`
  const file = path.join(directory, `${name}.relay`)
  const scope = Buffer.from(`wren-privacy-pools-relay-v1:${name}`)
  const key = Buffer.from(hkdfSync('sha256', Buffer.from(secret.slice(2), 'hex'), scope, '', 32))
  let closed = false
  const assertOpen = () => {
    if (closed) throw new Error('Relay journal is closed')
  }

  const syncDirectory = async () => {
    if (process.platform === 'win32') return
    const parent = await open(directory, 'r')
    try {
      await parent.sync()
    } finally {
      await parent.close()
    }
  }

  return {
    async read(): Promise<RelayReservation | null> {
      assertOpen()
      const stored = await open(file, 'r').catch((error: unknown) => {
        if (missing(error)) return null
        throw error
      })
      if (!stored) return null
      try {
        const stat = await stored.stat()
        if (!stat.isFile() || stat.size <= 28 || stat.size > 4096) throw new Error('Invalid relay journal')
        const bytes = await stored.readFile()
        assertOpen()
        const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
        decipher.setAAD(scope)
        decipher.setAuthTag(bytes.subarray(12, 28))
        const plain = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()])
        return reservation.parse(JSON.parse(plain.toString('utf8')))
      } finally {
        await stored.close()
      }
    },
    async write(entry: RelayReservation) {
      assertOpen()
      const nonce = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, nonce)
      cipher.setAAD(scope)
      const ciphertext = Buffer.concat([
        cipher.update(JSON.stringify(reservation.parse(entry))),
        cipher.final()
      ])
      await mkdir(directory, { recursive: true, mode: 0o700 })
      assertOpen()
      const tempPath = `${file}.${nonce.toString('hex')}.tmp`
      const temp = await open(tempPath, 'wx', 0o600)
      try {
        try {
          await temp.writeFile(Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]))
          await temp.sync()
        } finally {
          await temp.close()
        }
        assertOpen()
        await rename(tempPath, file)
        await syncDirectory()
      } catch (error) {
        await unlink(tempPath).catch(() => {})
        throw error
      }
    },
    async clear() {
      assertOpen()
      try {
        await unlink(file)
        await syncDirectory()
      } catch (error) {
        if (!missing(error)) throw error
      }
    },
    close: () => {
      closed = true
      key.fill(0)
    }
  }
}
