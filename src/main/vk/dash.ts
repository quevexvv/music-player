import { audioAssetDomains, directAudioUrl, matchesDomain } from './direct-audio'

export type MediaRequest = (url: string, options: RequestInit) => Promise<Response>

const manifestLimit = 256 * 1024
export type MediaRejection = 'request' | 'status' | 'mime' | 'range' | 'length' | 'body'

export const representationLimit = 24 * 1024 * 1024

export function mediaUrl(value: string, base?: string): URL | null {
  if (value.length > 8192) return null
  const url = URL.parse(value, base)
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
    !matchesDomain(url.hostname, audioAssetDomains)) return null
  return url
}

export function readManifest(body: string, url: string): { duration: number; representations: URL[] } | null {
  // Only the static single-file layout observed in VK is supported.
  if (/<!|<\s*(?:\w+:)?ContentProtection\b|\bsourceURL\s*=/i.test(body) ||
    !/<MPD\b[^>]*\btype\s*=\s*["']static["']/i.test(body) || !/<SegmentBase\b/i.test(body)) return null
  const duration = /\bmediaPresentationDuration\s*=\s*["']PT(?:(\d+)H)?(?:(\d+)M)?([\d.]+)S["']/i.exec(body)
  if (!duration) return null
  const seconds = Number(duration[1] ?? 0) * 3600 + Number(duration[2] ?? 0) * 60 + Number(duration[3])
  if (!Number.isFinite(seconds) || seconds <= 0) return null

  const bases = [...body.matchAll(/<BaseURL(?:\s[^>]*)?>\s*([^<]+?)\s*<\/BaseURL>/g)]
  if (!bases.length || bases.length > 4) return null
  const representations = bases.map(([, value]) => mediaUrl(value.replaceAll('&amp;', '&'), url))
  if (representations.some((value) => !value)) return null
  return { duration: seconds, representations: representations as URL[] }
}

export async function fetchMedia(
  request: MediaRequest,
  url: URL,
  mime: 'application/dash+xml' | 'audio/mp4' | 'audio/mpeg',
  signal: AbortSignal,
  observedLength?: number,
  rejected?: (reason: MediaRejection) => void,
): Promise<Buffer | null> {
  const direct = mime === 'audio/mpeg'
  const manifest = mime === 'application/dash+xml'
  if (!(direct ? directAudioUrl(url.href) : mediaUrl(url.href))) return null
  const limit = manifest ? manifestLimit : representationLimit
  const response = await request(url.href, {
    credentials: 'omit',
    redirect: 'error',
    ...(!manifest ? { headers: { Range: 'bytes=0-' } } : {}),
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  }).catch((error: unknown) => {
    rejected?.('request')
    throw error
  })
  const declared = response.headers.get('content-length')
  const length = declared === null ? null : Number(declared)
  const encoding = response.headers.get('content-encoding')?.toLowerCase()
  const encoded = Boolean(encoding && encoding !== 'identity')
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  const range = response.headers.get('content-range')
  const wholeRange = !manifest && response.status === 206 && length !== null && length > 0 &&
    range === `bytes 0-${length - 1}/${length}`
  const matchingType = contentType === mime || (mime === 'audio/mp4' &&
    (contentType === 'video/mp4' || contentType === 'application/mp4' || contentType === 'application/octet-stream'))
  let rejection: MediaRejection | undefined
  if (response.status !== 200 && response.status !== 206) rejection = 'status'
  else if (!matchingType) rejection = 'mime'
  else if (!(response.status === 200 && !range) && !wholeRange) rejection = 'range'
  else if ((observedLength !== undefined && observedLength !== length) || (!manifest && encoded) ||
    (length !== null && (!Number.isSafeInteger(length) || length <= 0 || length > limit)) ||
    (direct && length === null)) rejection = 'length'
  if (rejection || !response.body) {
    rejected?.(rejection ?? 'body')
    await response.body?.cancel()
    return null
  }

  const reader = response.body.getReader()
  const expected = !encoded ? length : null
  const destination = Buffer.alloc(expected ?? limit)
  let received = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) {
        if (received && (expected === null || received === expected)) return destination.subarray(0, received)
        rejected?.('length')
        return null
      }
      if (received + value.length > destination.length) {
        rejected?.('length')
        await reader.cancel()
        return null
      }
      destination.set(value, received)
      received += value.length
    }
  } finally {
    reader.releaseLock()
  }
}
