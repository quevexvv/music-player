import { randomUUID } from 'node:crypto'
import { link, open, realpath, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { fetchMedia, mediaUrl, readManifest } from './dash'
import type { MediaRejection, MediaRequest } from './dash'
import { isCompleteMp3 } from './direct-audio'
import type { DirectTrack } from './direct-audio'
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

export interface TrackResolutionStats {
  manifestsRead: number
  durationSkipped: number
  representationRequests: number
  rejected: Set<MediaRejection>
  audioReplies: number
  matched: number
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
  stats?: TrackResolutionStats,
): Promise<Buffer | null> {
  let selected: Buffer | null = null
  for (const address of manifestUrls) {
    signal.throwIfAborted()
    const url = mediaUrl(address)
    if (!url) continue
    const bytes = await readCandidate(request, url, 'application/dash+xml', signal)
    if (!bytes) continue
    const manifest = readManifest(bytes.toString('utf8'), address)
    if (!manifest) continue
    if (stats) stats.manifestsRead++
    const durationDiffers = snapshot.duration !== null && Math.abs(manifest.duration - snapshot.duration) > 0.5
    // A shared MSE timeline can report more than one track's duration.
    if (durationDiffers && snapshot.samples.length < 4) {
      if (stats) stats.durationSkipped++
      continue
    }

    const covered = new Set<Sample>()
    let file: Buffer | null = null
    for (const representation of manifest.representations) {
      if (stats) stats.representationRequests++
      const audio = await readCandidate(request, representation, 'audio/mp4', signal, undefined,
        (reason) => stats?.rejected.add(reason))
      if (!audio) continue
      if (stats) stats.audioReplies++
      const hits = snapshot.samples.filter(sample => audio.includes(sample.bytes))
      if (durationDiffers && hits.length !== snapshot.samples.length) continue
      hits.forEach(sample => covered.add(sample))
      if (!hits.length || file) continue
      const headers = hits.map(sample => snapshot.headers[sample.header])
      const initialization = headers[0] && headers.every(header => header?.equals(headers[0])) ? headers[0] : undefined
      file = completeM4a(audio, manifest.duration, initialization)
    }
    if (covered.size !== snapshot.samples.length) continue
    if (stats) stats.matched++
    if (selected && (!file || !selected.equals(file))) return null
    if (!file) return null
    selected = file
  }
  return selected
}

async function readCandidate(...args: Parameters<typeof fetchMedia>): Promise<Buffer | null> {
  try {
    return await fetchMedia(...args)
  } catch {
    args[3].throwIfAborted()
    return null
  }
}

export async function resolveDirectTrack(
  request: MediaRequest, track: DirectTrack, url: URL, signal: AbortSignal, length?: number,
): Promise<Buffer | null> {
  const audio = await readCandidate(request, url, 'audio/mpeg', signal, length)
  return audio && isCompleteMp3(audio, track.duration) ? audio : null
}

export async function publishTrack(
  directory: string, audio: Buffer, signal: AbortSignal, format: 'm4a' | 'mp3' = 'm4a', stem = 'VK Music',
): Promise<void> {
  if (!stem || /[<>:"/\\|?*\p{Cc}]/u.test(stem) || /^[. ]|[. ]$/.test(stem) || Buffer.byteLength(stem) > 181) {
    throw new Error('Invalid audio file name.')
  }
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
      const output = join(folder, suffix === 1 ? `${stem}.${format}` : `${stem} (${suffix}).${format}`)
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
