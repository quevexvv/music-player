import { randomUUID } from 'node:crypto'
import { link, open, realpath, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { fetchMedia, mediaUrl, readManifest } from './dash'
import type { MediaRequest } from './dash'
import { completeM4a } from './m4a'

interface Sample {
  bytes: Buffer
  header: number
}

interface TrackSnapshot {
  samples: Sample[]
  headers: Buffer[]
  duration: number | null
}

function byteArray(value: unknown, min: number, max = min): value is number[] {
  return Array.isArray(value) && value.length >= min && value.length <= max &&
    Array.from(value).every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)
}

export function readSnapshot(value: unknown): TrackSnapshot | null {
  if (!value || typeof value !== 'object' || !('samples' in value) || !('headers' in value) ||
    !('duration' in value) || (value.duration !== null &&
      (typeof value.duration !== 'number' || !Number.isFinite(value.duration) || value.duration <= 0)) ||
    !Array.isArray(value.samples) || value.samples.length < 2 || value.samples.length > 8 ||
    !Array.isArray(value.headers) || value.headers.length > 8) return null
  const headers: Buffer[] = []
  for (const header of value.headers) {
    if (!byteArray(header, 16, 32_768)) return null
    headers.push(Buffer.from(header))
  }
  const samples: Sample[] = []
  for (const sample of value.samples) {
    if (!sample || !byteArray(sample.bytes, 64) || !Number.isInteger(sample.header) ||
      sample.header < -1 || sample.header >= headers.length) return null
    const bytes = Buffer.from(sample.bytes)
    if (new Set(bytes).size < 24 || samples.some(item => item.bytes.equals(bytes))) return null
    samples.push({ bytes, header: sample.header })
  }
  return { samples, headers, duration: value.duration }
}

export async function resolveTrack(
  request: MediaRequest,
  manifestUrls: string[],
  snapshot: TrackSnapshot,
  signal: AbortSignal,
): Promise<Buffer | null> {
  let selected: Buffer | null = null
  for (const address of manifestUrls) {
    signal.throwIfAborted()
    const url = mediaUrl(address)
    if (!url) continue
    const bytes = await fetchMedia(request, url, 'application/dash+xml', signal)
    if (!bytes) continue
    const manifest = readManifest(bytes.toString('utf8'), address)
    if (!manifest) continue
    if (snapshot.duration !== null && Math.abs(manifest.duration - snapshot.duration) > 0.5) continue

    const covered = new Set<Sample>()
    let file: Buffer | null = null
    for (const representation of manifest.representations) {
      const audio = await fetchMedia(request, representation, 'audio/mp4', signal)
      if (!audio) continue
      const hits = snapshot.samples.filter(sample => audio.includes(sample.bytes))
      hits.forEach(sample => covered.add(sample))
      if (!hits.length || file) continue
      const headers = hits.map(sample => snapshot.headers[sample.header])
      const initialization = headers[0] && headers.every(header => header?.equals(headers[0])) ? headers[0] : undefined
      file = completeM4a(audio, manifest.duration, initialization)
    }
    if (covered.size !== snapshot.samples.length) continue
    if (selected && (!file || !selected.equals(file))) return null
    if (!file) return null
    selected = file
  }
  return selected
}

export async function publishTrack(directory: string, audio: Buffer, signal: AbortSignal): Promise<void> {
  const folder = await realpath(directory)
  const temporary = join(folder, `.vk-music-${randomUUID()}.part`)
  signal.throwIfAborted()
  const handle = await open(temporary, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(audio, { signal })
    } finally {
      await handle.close()
    }
    for (let suffix = 1; suffix <= 100; suffix++) {
      signal.throwIfAborted()
      const output = join(folder, suffix === 1 ? 'VK Music.m4a' : `VK Music (${suffix}).m4a`)
      try {
        await link(temporary, output)
        return
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
    throw new Error('No available VK Music file name.')
  } finally {
    await unlink(temporary).catch(() => {})
  }
}
