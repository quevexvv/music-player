import { directAudioUrl } from './direct-audio'

export type MediaRequest = (url: string, options: RequestInit) => Promise<Response>

const manifestLimit = 256 * 1024
export const representationLimit = 24 * 1024 * 1024

export function mediaUrl(value: string, base?: string): URL | null {
  const url = URL.parse(value, base)
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
    !url.hostname.endsWith('.okcdn.ru')) return null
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
): Promise<Buffer | null> {
  const direct = mime === 'audio/mpeg'
  if (!(direct ? directAudioUrl(url.href) : mediaUrl(url.href))) return null
  const limit = mime === 'application/dash+xml' ? manifestLimit : representationLimit
  const response = await request(url.href, {
    credentials: 'omit',
    redirect: 'error',
    ...(direct ? { headers: { Range: 'bytes=0-' } } : {}),
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  })
  const length = Number(response.headers.get('content-length'))
  const encoding = response.headers.get('content-encoding')?.toLowerCase()
  const encoded = Boolean(encoding && encoding !== 'identity')
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  const range = response.headers.get('content-range')
  const whole = response.status === 200 && !range ||
    direct && response.status === 206 && range === `bytes 0-${length - 1}/${length}`
  if (!whole || contentType !== mime || (observedLength !== undefined && observedLength !== length) ||
    !response.body || (mime !== 'application/dash+xml' && (encoded || length <= 0)) ||
    !Number.isSafeInteger(length) || length > limit) {
    await response.body?.cancel()
    return null
  }

  const reader = response.body.getReader()
  const expected = !encoded && length > 0 ? length : null
  const destination = Buffer.alloc(expected ?? limit)
  let received = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return received && (expected === null || received === expected) ? destination.subarray(0, received) : null
      if (received + value.length > destination.length) {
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
