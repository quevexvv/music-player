import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isCompleteMp3, readDirectTrack } from '../../src/main/vk/direct-audio'
import { parseBuffer, updateBuffer } from 'music-metadata'
import { expect, it } from 'vitest'
import { completeM4a, tagFragmentedM4a } from '../../src/main/vk/m4a'
import { prepareTrackExport, trackFileStem } from '../../src/main/vk/track-metadata'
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
  expect(mediaUrl('https://media.vkuseraudio.ru/audio')?.hostname).toBe('media.vkuseraudio.ru')
  expect(mediaUrl('https://media.vkuseraudio.ru.evil.test/audio')).toBeNull()
  expect(mediaUrl('https://vk.ru/audio')).toBeNull()
})

it('publishes without replacing files and leaves no partial output on cancellation', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'vk-save-test-'))
  try {
    await writeFile(join(folder, 'VK Music.m4a'), 'existing')
    await publishTrack(folder, Buffer.from('new recording'), new AbortController().signal)
    await expect(publishTrack(folder, Buffer.from('interrupted'), AbortSignal.abort())).rejects.toThrow()
    await expect(publishTrack(folder, Buffer.from('outside'), new AbortController().signal, 'mp3', '../escape')).rejects.toThrow()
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

it('produces portable names without dropping Unicode from tags', () => {
  expect(trackFileStem({ artist: 'А/Б', title: 'Тест: «Да?» /' })).toBe('А Б — Тест «Да »')
  expect(trackFileStem({ title: 'CON.ext' })).toBe('_CON.ext')
  expect(trackFileStem({ title: '.../???' })).toBe('VK Music')
  expect(Buffer.byteLength(trackFileStem({ title: '🎵'.repeat(100) }))).toBe(180)
})

it.each([
  { format: 'mp3' as const, file: 'direct-mp3.mp3', duration: 1.5 },
  { format: 'm4a' as const, file: 'fragmented-aac.mp4', duration: 1.668 },
])('writes actual $format title, artist and art without using the source playlist as an album', async ({ format, file, duration }) => {
  const input = await readFile(new URL(`../fixtures/${file}`, import.meta.url))
  const album = 'Оригинальный альбом'
  const audio = format === 'mp3'
    ? Buffer.from(await updateBuffer(input, { album }, { padding: 0 }))
    : tagFragmentedM4a(input, { album }, null)
  const cover = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jM1YAAAAASUVORK5CYII=', 'base64')
  const capture = {
    metadata: {
      title: 'Сигнал: вечер', artist: 'А/Б', album: 'Проверка',
      artwork: ['http://media.userapi.com/cover', 'https://media.userapi.com.evil.test/cover', 'https://media.userapi.com/ok.png'],
    },
  }
  const requested: string[] = []
  const result = await prepareTrackExport(audio, format, capture, async (url, options) => {
    requested.push(url)
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'error' })
    return new Response(new Uint8Array(cover), { headers: { 'content-type': 'image/png' } })
  }, new AbortController().signal)
  expect(requested).toEqual(['https://media.userapi.com/ok.png'])
  expect(result.stem).toBe('А Б — Сигнал вечер')
  expect(result.incomplete).toBe(false)
  const raw = await parseBuffer(result.audio)
  expect(raw.common).toMatchObject({ title: 'Сигнал: вечер', artist: 'А/Б', album })
  expect(Buffer.from(raw.common.picture![0].data)).toEqual(cover)

  if (format === 'mp3') {
    expect(isCompleteMp3(result.audio, duration)).toBe(true)
  } else {
    expect(completeM4a(result.audio, duration)).toEqual(result.audio)
    expect(raw.format.duration).toBeGreaterThan(1.5)
  }
  const fallback = await prepareTrackExport(result.audio, format, undefined, async () => {
    throw new Error('No cover request expected.')
  }, new AbortController().signal)
  expect(fallback.stem).toBe(result.stem)
  expect(fallback.audio).toBe(result.audio)
  expect(fallback.incomplete).toBe(false)
  const rawFallback = await prepareTrackExport(audio, format, undefined, async () => {
    throw new Error('No cover request expected.')
  }, new AbortController().signal)
  expect(rawFallback).toEqual({ audio, stem: 'VK Music', incomplete: true, artwork: false })
})

it('accepts a shared MSE duration only when one complete representation contains all fingerprints', async () => {
  const audio = await readFile(new URL('../fixtures/fragmented-aac.mp4', import.meta.url))
  const samples: { bytes: number[]; header: number }[] = []
  for (let offset = 0; offset < audio.length && samples.length < 4;) {
    const length = audio.readUInt32BE(offset)
    if (audio.toString('ascii', offset + 4, offset + 8) === 'mdat' && length >= 136) {
      samples.push({ bytes: [...audio.subarray(offset + 8, offset + 72)], header: -1 },
        { bytes: [...audio.subarray(offset + 72, offset + 136)], header: -1 })
    }
    offset += length
  }
  const snapshot = readSnapshot({ samples, headers: [], duration: 20 })!
  const address = 'https://media.vkuseraudio.ru/active.mpd'
  const manifest = '<MPD type="static" mediaPresentationDuration="PT1.668S"><BaseURL>active.mp4</BaseURL><SegmentBase/></MPD>'
  const request: MediaRequest = async (url, options) => {
    if (url === address) return new Response(manifest, { headers: { 'content-type': 'application/dash+xml' } })
    expect(options.headers).toMatchObject({ Range: 'bytes=0-' })
    return new Response(new Uint8Array(audio), {
      status: 206,
      headers: { 'content-type': 'application/octet-stream', 'content-length': String(audio.length),
        'content-range': `bytes 0-${audio.length - 1}/${audio.length}` },
    })
  }
  expect(await resolveTrack(request, [address], snapshot, new AbortController().signal)).toEqual(audio)
  const partial = await resolveTrack(async (url, options) => url === address ? request(url, options) :
    new Response(new Uint8Array(audio.subarray(0, 128)), { status: 206, headers: {
      'content-type': 'video/mp4', 'content-length': '128', 'content-range': `bytes 0-127/${audio.length}`,
    } }), [address], snapshot, new AbortController().signal)
  expect(partial).toBeNull()
})
