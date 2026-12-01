export const REMOTE_ARTWORK_SCHEME = 'wren-artwork'
export const REMOTE_ARTWORK_HOST = 'assets.coingecko.com'

const maxImageUrlLength = 2048
// A UTF-16 code unit can expand to three UTF-8 bytes, each percent-encoded.
const maxEncodedImageUrlLength = 9 * maxImageUrlLength

export function safeRemoteImageUrl(value: unknown, { encoded = false } = {}) {
  const limit = encoded ? maxEncodedImageUrlLength : maxImageUrlLength
  if (typeof value !== 'string' || value.length > limit) return ''
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && url.hostname === REMOTE_ARTWORK_HOST
      ? url.toString()
      : ''
  } catch {
    return ''
  }
}
