import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import type { Stats } from 'node:fs'
import { access, lstat, mkdir, open, opendir, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import type { IAudioMetadata, IPicture } from 'music-metadata'
import { FileTokenizer } from 'strtok3'
import type { IndexedTrack } from '../storage/library-db'

const extensions = new Set(['.mp3', '.m4a', '.flac', '.wav', '.ogg', '.opus'])
const maxArtworkBytes = 5 * 1024 * 1024
const metadataOptions = { maxMemoryAllocation: 8 * 1024 * 1024, maxMetadataEntries: 4000 }

class AudioFileTokenizer extends FileTokenizer {
  constructor(file: FileHandle, path: string, size: number, signal: AbortSignal) {
    super(file, { fileInfo: { path, size }, maxBufferSize: metadataOptions.maxMemoryAllocation, abortSignal: signal })
  }
}
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

export const audioTypes: Readonly<Record<string, string>> = {
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.flac': 'audio/flac',
  '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg',
}

export function insideRoot(root: string, candidate: string): boolean {
  const path = relative(root, candidate)
  return path !== '' && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)
}

async function audioFileInfo(path: string, root: string): Promise<Stats | null> {
  if (!insideRoot(root, path) || !extensions.has(extname(path).toLowerCase())) return null
  try {
    if (await realpath(root) !== root || await realpath(path) !== path) return null
    const info = await lstat(path)
    return info.isFile() && info.size > 0 ? info : null
  } catch {
    return null
  }
}

export async function openAudioFile(path: string, root: string, previous?: Stats) {
  const info = previous ?? await audioFileInfo(path, root)
  if (!info) return null
  const flags = process.platform === 'linux' ? constants.O_NOFOLLOW | constants.O_NONBLOCK : 0
  const file = await open(path, constants.O_RDONLY | flags).catch(() => null)
  if (!file) return null
  try {
    const opened = await file.stat()
    if (opened.isFile() && opened.dev === info.dev && opened.ino === info.ino &&
        opened.size === info.size && opened.mtimeMs === info.mtimeMs && opened.ctimeMs === info.ctimeMs &&
        await realpath(path) === path && await realpath(root) === root) {
      return { file, path }
    }
  } catch {
    // The path may disappear between the initial check and the open.
  }
  await file.close()
  return null
}

async function readMetadata(
  file: FileHandle, path: string, size: number, signal: AbortSignal,
): Promise<IAudioMetadata> {
  try {
    const { parseFromTokenizer } = await import('music-metadata')
    const tokenizer = new AudioFileTokenizer(file, path, size, signal)
    try {
      return await parseFromTokenizer(tokenizer, metadataOptions)
    } finally {
      await tokenizer.close()
    }
  } finally {
    if (file.fd !== -1) await file.close()
  }
}

function artworkExtension(data: Buffer): 'png' | 'jpg' | 'webp' | undefined {
  if (data.subarray(0, 8).equals(pngSignature)) return 'png'
  if (data[0] === 255 && data[1] === 216 && data[2] === 255) return 'jpg'
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'webp'
}

async function cacheArtwork(directory: string, picture?: IPicture): Promise<string | null> {
  if (!picture || picture.data.byteLength > maxArtworkBytes) return null
  const bytes = Buffer.from(picture.data)
  const extension = artworkExtension(bytes)
  if (!extension) return null
  const name = `${createHash('sha256').update(bytes).digest('hex')}.${extension}`
  const path = join(directory, name)
  if (await access(path).then(() => true, () => false)) return name
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const temporary = join(directory, randomUUID() + '.tmp')
  try {
    await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 })
    await rename(temporary, path)
  } catch (error) {
    await unlink(temporary).catch(() => {})
    throw error
  }
  return name
}

interface ScanResult {
  tracks: IndexedTrack[]
  unavailable: boolean
  errors: number
}

export async function scanFolder(
  root: string,
  indexed: ReadonlyMap<string, IndexedTrack>,
  artworks: string,
  signal: AbortSignal,
): Promise<ScanResult> {
  const result: ScanResult = { tracks: [], unavailable: false, errors: 0 }
  const pending = [root]

  while (pending.length) {
    signal.throwIfAborted()
    const directory = pending.pop()!
    try {
      if (await realpath(directory) !== directory) throw new Error('Directory moved.')
      for await (const entry of await opendir(directory)) {
        signal.throwIfAborted()
        const path = join(directory, entry.name)
        if (entry.isDirectory()) {
          pending.push(path)
        } else if (entry.isFile() && extensions.has(extname(path).toLowerCase())) {
          try {
            const info = await audioFileInfo(path, root)
            if (!info) throw new Error('Invalid audio file.')
            const opened = await openAudioFile(path, root, info)
            if (!opened) throw new Error('File is unavailable.')
            const previous = indexed.get(path)
            if (previous?.modified === info.mtimeMs && previous.changed === info.ctimeMs && previous.size === info.size) {
              await opened.file.close()
              result.tracks.push(previous)
              continue
            }
            const { common, format } = await readMetadata(opened.file, path, info.size, signal)
            signal.throwIfAborted()
            if (!format.codec || format.hasAudio === false) throw new Error('Invalid audio file.')
            const current = await audioFileInfo(path, root)
            if (!current || current.dev !== info.dev || current.ino !== info.ino ||
                current.size !== info.size || current.mtimeMs !== info.mtimeMs || current.ctimeMs !== info.ctimeMs) {
              throw new Error('File changed during scan.')
            }
            const artwork = await cacheArtwork(artworks, common.picture?.[0]).catch(() => {
              result.errors++
              return null
            })
            result.tracks.push({
              path, title: common.title?.slice(0, 500).trim() || basename(path, extname(path)),
              artist: common.artist?.slice(0, 500).trim() || '', album: common.album?.slice(0, 500).trim() || '',
              duration: Number.isFinite(format.duration) ? Math.max(0, format.duration!) : 0,
              artwork, size: info.size, modified: info.mtimeMs, changed: info.ctimeMs,
            })
          } catch {
            signal.throwIfAborted()
            result.errors++
          }
        }
      }
    } catch {
      signal.throwIfAborted()
      result.errors++
      if (directory === root) return { tracks: [], unavailable: true, errors: result.errors }
    }
    await setImmediate(undefined, { signal })
  }
  return result
}
