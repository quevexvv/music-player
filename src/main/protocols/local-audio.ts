import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { extname } from 'node:path'
import { Readable } from 'node:stream'
import type { Session } from 'electron'
import { localAudioScheme } from '../../shared/local-track'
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

export function registerLocalAudio(session: Session, tracks: LocalTrackRegistration): void {
  session.protocol.handle(localAudioScheme, async (request) => {
    const url = new URL(request.url)
    const match = /^\/track\/([0-9a-f-]{36})$/.exec(url.pathname)
    if (request.method !== 'GET' || url.host !== 'library' || url.username || url.password ||
      url.search || url.hash || !match) return new Response(null, { status: 404 })

    const path = await tracks.resolve(match[1])
    if (!path) return new Response(null, { status: 404 })

    const noFollow = process.platform === 'linux' ? constants.O_NOFOLLOW : 0
    const file = await open(path, constants.O_RDONLY | noFollow).catch(() => null)
    if (!file) return new Response(null, { status: 404 })

    let bodyOwned = false
    try {
      const info = await file.stat()
      if (!info.isFile() || info.size === 0) return new Response(null, { status: 404 })
      const header = request.headers.get('range')
      const range = header === null ? { start: 0, end: info.size - 1 } : parseByteRange(header, info.size)
      if (!range) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${info.size}` } })

      const { start, end } = range
      const headers = new Headers({
        'content-type': extname(path).toLowerCase() === '.mp3' ? 'audio/mpeg' : 'audio/mp4',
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
