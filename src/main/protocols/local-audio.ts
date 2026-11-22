import { readFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { Readable } from 'node:stream'
import type { Session } from 'electron'
import { localAudioScheme } from '../../shared/local-track'
import type { LocalLibrary } from '../library/library'
import { audioTypes, openAudioFile } from '../library/scan'
import type { LocalTrackRegistration } from '../library/local-track'

export function parseByteRange(header: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=([0-9]*)-([0-9]*)$/.exec(header)
  if (!match || (!match[1] && !match[2])) return null
  const left = match[1] ? Number(match[1]) : undefined
  const right = match[2] ? Number(match[2]) : undefined
  if ((left !== undefined && !Number.isSafeInteger(left)) ||
    (right !== undefined && !Number.isSafeInteger(right))) return null
  const start = left ?? Math.max(0, size - (right ?? 0))
  const end = left === undefined ? size - 1 : Math.min(right ?? size - 1, size - 1)
  return start <= end && start < size ? { start, end } : null
}

export function registerLocalAudio(session: Session, tracks: LocalTrackRegistration, library: LocalLibrary): void {
  session.protocol.handle(localAudioScheme, async (request) => {
    const url = new URL(request.url)
    if (request.method !== 'GET' || url.host !== 'library' || url.username || url.password ||
      url.search || url.hash) return new Response(null, { status: 404 })

    const artwork = /^\/artwork\/([0-9a-f]{64}\.(png|jpg|webp))$/.exec(url.pathname)
    if (artwork) {
      const bytes = await readFile(join(library.artworkPath, artwork[1])).catch(() => null)
      if (!bytes) return new Response(null, { status: 404 })
      return new Response(new Uint8Array(bytes), {
        headers: {
          'content-type': artwork[2] === 'jpg' ? 'image/jpeg' : `image/${artwork[2]}`,
          'x-content-type-options': 'nosniff',
        },
      })
    }

    const match = /^\/track\/([0-9a-f-]{36})$/.exec(url.pathname)
    if (!match) return new Response(null, { status: 404 })
    const legacy = await tracks.resolve(match[1])
    const opened = legacy ? await openAudioFile(legacy, dirname(legacy)) : await library.open(match[1])
    if (!opened) return new Response(null, { status: 404 })
    const { file, path } = opened

    let bodyOwned = false
    try {
      const info = await file.stat()
      if (!info.isFile() || info.size === 0) return new Response(null, { status: 404 })
      const header = request.headers.get('range')
      const range = header === null ? { start: 0, end: info.size - 1 } : parseByteRange(header, info.size)
      if (!range) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${info.size}` } })

      const { start, end } = range
      const headers = new Headers({
        'content-type': audioTypes[extname(path).toLowerCase()],
        'accept-ranges': 'bytes',
        'content-length': String(end - start + 1),
      })
      if (header !== null) headers.set('content-range', `bytes ${start}-${end}/${info.size}`)
      const stream = file.createReadStream({ start, end, signal: request.signal })
      const body = Readable.toWeb(stream) as ReadableStream<Uint8Array>
      const response = new Response(body, { status: header === null ? 200 : 206, headers })
      bodyOwned = true
      return response
    } catch {
      return new Response(null, { status: 404 })
    } finally {
      // A stream owns the descriptor after it has been created.
      if (file.fd !== -1 && !bodyOwned) await file.close().catch(() => {})
    }
  })
}
