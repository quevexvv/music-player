import type { TagPatch } from 'music-metadata'
import type { MediaRequest } from './dash'
import { audioAssetDomains, matchesDomain } from './direct-audio'
import { tagFragmentedM4a } from './m4a'

type TrackMetadata = {
  title?: string
  artist?: string
}
type Artwork = { format: 'image/jpeg' | 'image/png'; data: Buffer }

const maxArtworkBytes = 2 * 1024 * 1024
export interface ArtworkDiagnostics {
  candidates: number
  attempted: number
  received: number
  usable: boolean
  written: boolean
}

export type ArtworkDecoder = (data: Buffer) => Promise<Buffer | null>
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

function cleanText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.slice(0, 512).replace(/\p{Cs}/gu, '').normalize('NFC')
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/\s+/g, ' ').trim()
  return text || undefined
}

export function trackFileStem(metadata: TrackMetadata): string {
  const label = [metadata.artist, metadata.title].filter(Boolean).join(' — ')
    .replace(/[<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '')
  // Leave room for a collision suffix and the extension on common filesystems.
  let name = ''
  for (const character of label) {
    if (Buffer.byteLength(name + character) > 180) break
    name += character
  }
  name = name.replace(/[. ]+$/g, '')
  if (/^(?:con(?:in\$|out\$)?|prn|aux|nul|(?:com|lpt)[1-9¹²³])(?:\s*\.|$)/i.test(name)) name = '_' + name
  return name || 'VK Music'
}

function artworkUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > 4096) return null
  const url = URL.parse(value)
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port ||
      !matchesDomain(url.hostname, [...audioAssetDomains, 'vkuserphoto.ru'])) return null
  url.hash = ''
  return url
}

function readCapturedMetadata(value: unknown): TrackMetadata & { artwork: unknown[] } {
  if (!value || typeof value !== 'object' || !('metadata' in value) ||
      !value.metadata || typeof value.metadata !== 'object') return { artwork: [] }
  const data = value.metadata as Record<string, unknown>
  return {
    title: cleanText(data.title), artist: cleanText(data.artist),
    artwork: Array.isArray(data.artwork) ? data.artwork.slice(0, 4) : [],
  }
}

async function readArtwork(request: MediaRequest, value: unknown, signal: AbortSignal): Promise<Buffer | null> {
  try {
    if (typeof value !== 'string') return null
    if (value.startsWith('data:')) {
      if (value.length > 2_800_000) return null
      const base64 = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)?.[1]
      const data = base64 ? Buffer.from(base64, 'base64') : null
      return data && data.length <= maxArtworkBytes ? data : null
    }
    const url = artworkUrl(value)
    if (!url) return null
    const response = await request(url.href, { credentials: 'omit', redirect: 'error', signal })
    const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    const encoding = response.headers.get('content-encoding')
    if (response.status !== 200 || !response.body ||
        (mime && !['image/jpeg', 'image/png', 'image/webp', 'application/octet-stream'].includes(mime)) ||
        (encoding && encoding !== 'identity') || Number(response.headers.get('content-length')) > maxArtworkBytes) {
      await response.body?.cancel()
      return null
    }

    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.length
        if (size > maxArtworkBytes) {
          await reader.cancel()
          return null
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    return Buffer.concat(chunks, size)
  } catch {
    return null
  }
}

async function compatibleArtwork(data: Buffer, decode?: ArtworkDecoder): Promise<Artwork | null> {
  if (data.subarray(0, 8).equals(pngSignature)) return { format: 'image/png', data }
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return { format: 'image/jpeg', data }
  if (decode && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') {
    const png = await decode(data).catch(() => null)
    if (png?.subarray(0, 8).equals(pngSignature) && png.length <= maxArtworkBytes) return { format: 'image/png', data: png }
  }
  return null
}

export async function prepareTrackExport(
  audio: Buffer, format: 'mp3' | 'm4a', capture: unknown, request: MediaRequest, signal: AbortSignal, decode?: ArtworkDecoder, diagnostics?: ArtworkDiagnostics,
): Promise<{ audio: Buffer; stem: string; incomplete: boolean; artwork: boolean }> {
  const { artwork, ...captured } = readCapturedMetadata(capture)
  if (diagnostics) diagnostics.candidates = artwork.length
  const { parseBuffer, updateBuffer } = await import('music-metadata')
  const embedded = await parseBuffer(audio, { mimeType: format === 'mp3' ? 'audio/mpeg' : 'audio/mp4' }, {
    maxMemoryAllocation: 8 * 1024 * 1024, maxMetadataEntries: 4000,
  }).then(({ common }) => common, () => undefined)
  const title = captured.title ?? cleanText(embedded?.title)
  const artist = captured.artist ?? cleanText(embedded?.artist)
  const stem = trackFileStem({ title, artist })
  const incomplete = !title || !artist
  const patch: TrackMetadata = {}
  if (captured.title) patch.title = captured.title
  if (captured.artist) patch.artist = captured.artist

  const embeddedArtwork = Boolean(embedded?.picture?.length)
  const artworkDeadline = artwork.length ? AbortSignal.any([signal, AbortSignal.timeout(4000)]) : signal
  let cover: Artwork | null = null
  for (const url of artwork) {
    if (artworkDeadline.aborted) break
    if (!artworkUrl(url) && !(typeof url === 'string' && url.startsWith('data:image/'))) continue
    if (diagnostics) diagnostics.attempted++
    const data = await readArtwork(request, url, artworkDeadline)
    if (data?.length) {
      if (diagnostics) diagnostics.received++
      cover = await compatibleArtwork(data, decode)
    }
    if (cover) {
      if (diagnostics) diagnostics.usable = true
      break
    }
  }
  signal.throwIfAborted()
  if (!Object.keys(patch).length && !cover) return { audio, stem, incomplete, artwork: embeddedArtwork }

  try {
    const tags: TagPatch = cover ? { ...patch, picture: [{ ...cover, type: 'Cover (front)' }] } : patch
    const updated = format === 'm4a' ? tagFragmentedM4a(audio, patch, cover)
      : Buffer.from(await updateBuffer(audio, tags, { padding: 0 }))
    if (diagnostics) diagnostics.written = Boolean(cover)
    return { audio: updated, stem, incomplete, artwork: embeddedArtwork || Boolean(cover) }
  } catch {
    // Preserve verified audio if the original container has unsupported tags.
    return { audio, stem, incomplete: true, artwork: embeddedArtwork }
  }
}
