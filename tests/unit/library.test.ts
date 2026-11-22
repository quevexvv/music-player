import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openAudioFile, scanFolder } from '../../src/main/library/scan'
import { nextQueueTrack, queueOrder } from '../../src/main/library/queue'
import { writeAtomicJson } from '../../src/main/storage/atomic-json'
import { LibraryDatabase } from '../../src/main/storage/library-db'
import type { IndexedTrack } from '../../src/main/storage/library-db'

let temp: string
beforeEach(async () => { temp = await realpath(await mkdtemp(join(tmpdir(), 'vk-library-test-'))) })
afterEach(async () => { await rm(temp, { recursive: true, force: true }) })

const query = { search: '', album: '', playlist: '' }
const makeTrack = (path: string, title: string): IndexedTrack => ({
  path, title, artist: 'Исполнитель', album: 'Ночь', duration: 12, artwork: null, size: 100, modified: 1, changed: 1,
})

describe('local library persistence', () => {
  it('rolls back failed scans and reopens ordered playlists and queue state', () => {
    const file = join(temp, 'library.sqlite')
    const db = new LibraryDatabase(file)
    const folder = db.addFolder(temp)
    const first = makeTrack(join(temp, 'a.mp3'), 'Альфа')
    const second = makeTrack(join(temp, 'b.mp3'), 'Бета')
    db.applyScan(folder, [first, second], false, 0)
    const [a, b] = db.page(query, 0).tracks
    expect(db.page({ ...query, search: 'ИСПОЛНИТЕЛЬ', album: 'НОЧ' }, 0).total).toBe(2)
    expect(db.page({ ...query, search: '%' }, 0).total).toBe(0)
    expect(() => db.applyScan(folder, [{ ...first, title: 'Новое название' }, { ...second, size: Number.NaN }], false, 0)).toThrow()
    expect(db.page(query, 0).tracks.map(({ title }) => title)).toEqual(['Альфа', 'Бета'])
    expect(db.page(query, 0).tracks.every(({ available }) => available)).toBe(true)

    const playlist = db.createPlaylist('Вечер')
    expect(() => db.createPlaylist('вечер')).toThrow()
    expect(() => db.addTrack('missing', a.id)).toThrow()
    db.addTrack(playlist, a.id)
    db.addTrack(playlist, a.id)
    db.addTrack(playlist, b.id)
    db.moveTrack(playlist, b.id, -1)
    expect(db.play(b.id, { ...query, playlist }).index).toBe(0)
    db.position(b.id, 2.4)
    db.repeat('all')
    db.close()

    const reopened = new LibraryDatabase(file)
    try {
      expect(reopened.queue()).toMatchObject({ track: { id: b.id }, position: 2.4, repeat: 'all', length: 2, active: true })
      expect(reopened.page({ ...query, playlist }, 0).tracks.map(({ id }) => id)).toEqual([b.id, a.id])
      reopened.applyScan(folder, [], true, 1)
      expect(reopened.queue()).toMatchObject({ track: { id: b.id, available: false }, position: 2.4 })
      reopened.applyScan(folder, [first], false, 0)
      expect(reopened.queue()).toMatchObject({ track: { id: a.id }, position: 0, length: 1 })
      expect(reopened.page({ ...query, playlist }, 0).tracks.map(({ id }) => id)).toEqual([a.id])
      reopened.selectSingleFile()
      expect(reopened.step('ended', a.id)).toMatchObject({ track: { id: a.id }, active: false, advanced: false })
      reopened.removeFolder(folder)
      expect(reopened.page(query, 0).total).toBe(0)
      expect(reopened.page({ ...query, playlist }, 0).total).toBe(0)
      const restoredFolder = reopened.addFolder(temp)
      reopened.applyScan(restoredFolder, [first, second], false, 0)
      expect(reopened.page({ ...query, playlist }, 0).tracks.map(({ id }) => id)).toEqual([b.id, a.id])
      reopened.removeTrack(playlist, a.id)
      expect(reopened.page({ ...query, playlist }, 0).tracks.map(({ id }) => id)).toEqual([b.id])
      reopened.renamePlaylist(playlist, 'Утро')
      expect(reopened.state(new Set()).playlists).toEqual([{ id: playlist, name: 'Утро' }])
    } finally {
      reopened.close()
    }
  })

  it('keeps the settings file when writing a replacement fails', async () => {
    const path = join(temp, 'settings.json')
    await writeAtomicJson(path, { version: 1 })
    const invalid = { toJSON() { throw new Error('Write interrupted.') } }
    await expect(writeAtomicJson(path, invalid)).rejects.toThrow('Write interrupted.')
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 1 })
    await writeAtomicJson(path, { version: 2 })
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 2 })
  })

  it('pages ten thousand entries in bounded result sets', () => {
    const db = new LibraryDatabase(':memory:')
    try {
      const folder = db.addFolder(temp)
      db.applyScan(folder, Array.from({ length: 10_000 }, (_, index) =>
        makeTrack(join(temp, `${index}.mp3`), `Композиция ${String(index).padStart(4, '0')}`)), false, 0)
      const page = db.page(query, 9940)
      expect(page.total).toBe(10_000)
      expect(page.tracks).toHaveLength(60)
      expect(db.page({ ...query, search: 'КОМПОЗИЦИЯ 6499' }, 0).tracks[0]?.title).toBe('Композиция 6499')
    } finally {
      db.close()
    }
  })
})

describe('background indexing', () => {
  it('handles damaged, untagged and Cyrillic filenames and ignores linked subtrees', async () => {
    const root = join(temp, 'music')
    const outside = join(temp, 'outside')
    const artwork = join(temp, 'artwork')
    await Promise.all([mkdir(root), mkdir(outside)])
    const fixture = await readFile(new URL('../fixtures/direct-mp3.mp3', import.meta.url))
    const track = join(root, 'Музыка.MP3')
    const other = join(outside, 'external.mp3')
    await Promise.all([writeFile(track, fixture), writeFile(other, fixture), writeFile(join(root, 'invalid.mp3'), '')])
    await symlink(outside, join(root, 'linked'), 'junction')
    const signal = new AbortController().signal
    const timestamp = new Date('2025-01-01T00:00:00Z')
    await utimes(track, timestamp, timestamp)
    const result = await scanFolder(root, new Map(), artwork, signal)
    expect(result).toMatchObject({ unavailable: false, errors: 1, tracks: [{ title: 'Музыка', artwork: null }] })
    expect(await openAudioFile(other, root)).toBeNull()
    expect(await openAudioFile(join(root, 'linked', 'external.mp3'), root)).toBeNull()
    const opened = await openAudioFile(track, root)
    expect(opened?.path).toBe(track)
    await opened?.file.close()
    const cache = new Map(result.tracks.map((entry) => [entry.path, entry]))
    expect(await scanFolder(root, cache, artwork, signal)).toEqual(result)
    const replacement = join(root, 'replace.tmp')
    await writeFile(replacement, Buffer.alloc(fixture.length))
    await utimes(replacement, timestamp, timestamp)
    await rename(replacement, track)
    expect((await stat(track)).mtimeMs).toBe(result.tracks[0].modified)
    expect(await scanFolder(root, cache, artwork, signal)).toMatchObject({ errors: 2, tracks: [] })
    const controller = new AbortController()
    const scan = scanFolder(root, cache, artwork, controller.signal)
    controller.abort()
    await expect(scan).rejects.toMatchObject({ name: 'AbortError' })
    await rename(root, join(temp, 'detached'))
    expect(await scanFolder(root, cache, artwork, signal)).toMatchObject({ unavailable: true, tracks: [] })
  })
})

describe('queue ordering', () => {
  it('handles empty, one track, exhaustion, missing files and repeat', () => {
    expect(nextQueueTrack([], 'a', 'next', 'all')).toBeUndefined()
    const a = { id: 'a', available: true }
    const entries = [a, { id: 'b', available: false }, { id: 'c', available: true }]
    expect(nextQueueTrack([a], 'a', 'ended', 'off')).toBeUndefined()
    expect(nextQueueTrack([a], 'a', 'ended', 'one')).toBe('a')
    expect(nextQueueTrack(entries, 'a', 'ended', 'off')).toBe('c')
    expect(nextQueueTrack(entries, 'a', 'previous', 'all')).toBe('c')
    expect(nextQueueTrack(entries, 'c', 'next', 'off')).toBeUndefined()
    expect(nextQueueTrack(entries, 'b', 'ended', 'one')).toBe('c')
    const shuffled = queueOrder(['a', 'b', 'c'], 'b', true)
    expect(shuffled[0]).toBe('b')
    expect([...shuffled].sort()).toEqual(['a', 'b', 'c'])
  })
})
