import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readDirectTrack } from '../../src/main/vk/direct-audio'
import { expect, it } from 'vitest'
import { mediaUrl } from '../../src/main/vk/dash'
import type { MediaRequest } from '../../src/main/vk/dash'
import { publishTrack, readSnapshot, resolveDirectTrack, resolveTrack } from '../../src/main/vk/save-track'

function integer(value: number): Buffer {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32BE(value)
  return bytes
}

function box(type: string, ...payload: Buffer[]): Buffer {
  return Buffer.concat([integer(8 + payload.reduce((size, bytes) => size + bytes.length, 0)), Buffer.from(type), ...payload])
}

it('matches the active track, restores its header, and rejects incomplete media', async () => {
  const first = Buffer.from(Array.from({ length: 64 }, (_, index) => index + 1))
  const second = Buffer.from(Array.from({ length: 64 }, (_, index) => index + 101))
  const init = Buffer.concat([
    box('ftyp'),
    box('moov',
      box('trak', box('mdia',
        box('hdlr', Buffer.alloc(8), Buffer.from('soun')),
        box('mdhd', Buffer.alloc(12), integer(1000)),
        box('minf', box('stbl', box('stsd', integer(0), integer(1), box('mp4a')))))),
      box('mvex', box('trex', integer(0), integer(1), integer(1), integer(1000), integer(64)))),
  ])
  const fragment = (start: number, audio: Buffer, size = audio.length) => {
    const run = box('trun', integer(0x201), integer(1), integer(0), integer(size))
    const moof = box('moof', box('traf', box('tfhd', integer(0), integer(1)),
      box('tfdt', integer(0), integer(start)), run))
    moof.writeUInt32BE(moof.length + 8, moof.length - 8)
    return Buffer.concat([moof, box('mdat', audio)])
  }
  const bytes = Buffer.concat([fragment(0, first), fragment(1000, second)])
  const cdn = 'https://media.okcdn.ru'
  const manifest = (representation: string) => `<MPD type="static" mediaPresentationDuration="PT2S">
    <Representation><BaseURL>${representation}</BaseURL><SegmentBase/></Representation></MPD>`
  const response = (body: string | Buffer, mime: string, length = Buffer.byteLength(body)) =>
    new Response(typeof body === 'string' ? body : new Uint8Array(body), {
      headers: { 'content-type': mime, 'content-length': String(length) },
    })
  let truncated = false
  let badSampleSize = false
  const request: MediaRequest = async (url, options) => {
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'error' })
    const path = new URL(url).pathname
    if (path === '/stale.mpd') throw new TypeError('Could not load synthetic manifest')
    if (path.endsWith('.mpd')) {
      return new Response(manifest(path.replace('.mpd', '.mp4')), {
        headers: { 'content-type': 'application/dash+xml', 'content-length': '32', 'content-encoding': 'gzip' },
      })
    }
    if (path === '/next.mp4') return response(fragment(0, second), 'audio/mp4')
    if (truncated) return response(bytes.subarray(0, -8), 'audio/mp4', bytes.length)
    if (badSampleSize) return response(Buffer.concat([fragment(0, first, 4096), fragment(1000, second)]), 'audio/mp4')
    return response(bytes, 'audio/mp4')
  }
  const snapshot = readSnapshot({
    duration: 2, headers: [[...init]], samples: [{ bytes: [...first], header: 0 }, { bytes: [...second], header: 0 }],
  })!
  const signal = new AbortController().signal
  const manifests = [`${cdn}/stale.mpd`, `${cdn}/next.mpd`, `${cdn}/current.mpd`]
  expect(await resolveTrack(request, manifests, snapshot, signal)).toEqual(Buffer.concat([init, bytes]))
  expect(await resolveTrack(request, manifests, { ...snapshot, duration: 3 }, signal)).toBeNull()
  truncated = true
  expect(await resolveTrack(request, manifests, snapshot, signal)).toBeNull()
  truncated = false
  badSampleSize = true
  expect(await resolveTrack(request, manifests, snapshot, signal)).toBeNull()
  expect(mediaUrl('https://media.okcdn.ru.evil.test/audio')).toBeNull()
  expect(mediaUrl('https://name@media.okcdn.ru/audio')).toBeNull()
})

it('publishes without replacing files and leaves no partial output on cancellation', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'vk-save-test-'))
  try {
    await writeFile(join(folder, 'VK Music.m4a'), 'existing')
    await publishTrack(folder, Buffer.from('new recording'), new AbortController().signal)
    await expect(publishTrack(folder, Buffer.from('interrupted'), AbortSignal.abort())).rejects.toThrow()
    expect((await readdir(folder)).sort()).toEqual(['VK Music (2).m4a', 'VK Music.m4a'])
    expect(await readFile(join(folder, 'VK Music.m4a'), 'utf8')).toBe('existing')
    expect(await readFile(join(folder, 'VK Music (2).m4a'), 'utf8')).toBe('new recording')
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

it('accepts a complete direct MP3 and rejects partial, mismatched and untrusted responses', async () => {
  const mp3 = await readFile(new URL('../fixtures/direct-mp3.mp3', import.meta.url))
  const track = readDirectTrack({ directUrl: 'https://media.vkuseraudio.net/track', duration: 1.5 })!
  const signal = new AbortController().signal
  const response = (start = 0, body = mp3) => new Response(new Uint8Array(body), {
    status: 206,
    headers: {
      'content-type': 'audio/mpeg', 'content-length': String(body.length),
      'content-range': `bytes ${start}-${start + body.length - 1}/${mp3.length}`,
    },
  })
  const request: MediaRequest = async (url, options) => {
    expect(url).toBe(track.url.href)
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'error', headers: { Range: 'bytes=0-' } })
    return response()
  }
  expect(await resolveDirectTrack(request, track, track.url, signal, mp3.length)).toEqual(mp3)
  expect(await resolveDirectTrack(request, track, track.url, signal, mp3.length + 1)).toBeNull()
  expect(await resolveDirectTrack(async () => response(1, mp3.subarray(1)), track, track.url, signal)).toBeNull()
  expect(await resolveDirectTrack(request, { ...track, duration: 5 }, track.url, signal)).toBeNull()
  expect(await resolveDirectTrack(request, track, new URL('https://vkuseraudio.net.example.org/track'), signal)).toBeNull()
})
