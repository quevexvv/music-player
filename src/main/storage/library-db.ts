import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { libraryPageSize } from '../../shared/library'
import type { LibraryPage, LibraryState, LibraryTrack, LocalQueue, RepeatMode, TrackQuery } from '../../shared/library'
import { nextQueueTrack, queueOrder } from '../library/queue'
import { librarySchema } from './library-schema'

export interface IndexedTrack {
  path: string
  title: string
  artist: string
  album: string
  duration: number
  artwork: string | null
  size: number
  modified: number
  changed: number
}

interface TrackRecord extends IndexedTrack {
  id: string
  available: number
}

export interface FolderRecord {
  id: string
  path: string
  unavailable: number
  errors: number
}

function normalized(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('ru')
}

function trackView(row: TrackRecord): LibraryTrack {
  const { id, title, artist, album, duration, artwork, available } = row
  return {
    id, title, artist, album, duration,
    artwork: artwork ? `vk-local-audio://library/artwork/${artwork}` : null,
    available: Boolean(available),
  }
}

const trackColumns = 't.id, t.title, t.artist, t.album, t.duration, t.artwork, t.available'
const allTracks = 'WHERE t.folder_id IS NOT NULL AND t.available = 1'
const trackFilters = "AND instr(t.search_text, ?) > 0 AND (? = '' OR instr(t.album_key, ?) > 0)"
const trackOrder = 'ORDER BY pt.position, t.search_text, t.id'

export class LibraryDatabase {
  private readonly db: DatabaseSync

  constructor(path: string) {
    this.db = new DatabaseSync(path, { enableForeignKeyConstraints: true })
    try {
      this.db.exec('PRAGMA journal_mode = WAL')
      const version = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
      if (version === 0) this.transaction(() => this.db.exec(librarySchema))
      else if (version !== 1) throw new Error('Unsupported library schema.')
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  close() {
    this.db.close()
  }

  private transaction<T>(operation: () => T): T {
    this.db.exec('BEGIN')
    try {
      const result = operation()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  folders(): FolderRecord[] {
    return this.db.prepare('SELECT * FROM folders ORDER BY path').all() as unknown as FolderRecord[]
  }

  addFolder(path: string): string {
    const id = randomUUID()
    this.db.prepare('INSERT INTO folders(id, path) VALUES (?, ?)').run(id, path)
    return id
  }

  removeFolder(id: string) {
    this.transaction(() => {
      this.db.prepare('UPDATE tracks SET available = 0 WHERE folder_id = ?').run(id)
      this.db.prepare('DELETE FROM folders WHERE id = ?').run(id)
    })
  }

  state(scanning: ReadonlySet<string>, failed: ReadonlySet<string> = new Set()): LibraryState {
    return {
      folders: this.folders().map(({id, path, errors, unavailable}) => ({
        id, name: basename(path) || path, errors,
        state: scanning.has(id) ? 'scanning' : failed.has(id) ? 'error' : unavailable ? 'unavailable' : 'ready',
      })),
      playlists: this.db.prepare('SELECT id, name FROM playlists ORDER BY name_key').all() as LibraryState['playlists'],
    }
  }

  indexed(folder: string): Map<string, TrackRecord> {
    const rows = this.db.prepare('SELECT * FROM tracks WHERE folder_id = ?').all(folder) as unknown as TrackRecord[]
    return new Map(rows.map((entry) => [entry.path, entry]))
  }

  applyScan(folder: string, tracks: IndexedTrack[], unavailable: boolean, errors: number) {
    this.transaction(() => {
      const existing = this.indexed(folder)
      this.db.prepare(`UPDATE folders SET unavailable = ?, errors = ? WHERE id = ?
        AND (unavailable != ? OR errors != ?)`).run(Number(unavailable), errors, folder, Number(unavailable), errors)
      const index = this.db.prepare(`
        INSERT INTO tracks (id, folder_id, path, title, artist, album, search_text, album_key, duration, artwork, size, modified, changed, available)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        ON CONFLICT(path) DO UPDATE SET
          folder_id = excluded.folder_id, title = excluded.title, artist = excluded.artist, album = excluded.album,
          search_text = excluded.search_text, album_key = excluded.album_key, duration = excluded.duration,
          artwork = excluded.artwork, size = excluded.size, modified = excluded.modified, changed = excluded.changed, available = 1
      `)
      for (const { path, title, artist, album, duration, artwork, size, modified, changed } of tracks) {
        const previous = existing.get(path)
        existing.delete(path)
        if (previous?.available && previous.size === size && previous.modified === modified &&
            previous.changed === changed && previous.title === title && previous.artist === artist &&
            previous.album === album && previous.duration === duration && previous.artwork === artwork) continue
        index.run(randomUUID(), folder, path, title, artist, album, normalized(`${title} ${artist} ${album}`),
          normalized(album), duration, artwork, size, modified, changed)
      }
      const markMissing = this.db.prepare('UPDATE tracks SET available = 0 WHERE id = ?')
      for (const { id, available } of existing.values()) {
        if (available) markMissing.run(id)
      }
      const current = this.db.prepare('SELECT track_id FROM queue_state').get()?.track_id
      if (!unavailable && typeof current === 'string' && [...existing.values()].some(({ id }) => id === current)) {
        this.replaceMissingTrack(current)
      }
    })
  }

  location(id: string): { path: string; root: string; folderId: string } | undefined {
    return this.db.prepare(`
      SELECT t.path AS path, f.path AS root, f.id AS folderId FROM tracks t JOIN folders f ON f.id = t.folder_id
      WHERE t.id = ? AND t.available = 1
    `).get(id) as { path: string; root: string; folderId: string } | undefined
  }

  markUnavailable(id: string) {
    this.transaction(() => {
      this.db.prepare('UPDATE tracks SET available = 0 WHERE id = ?').run(id)
      this.replaceMissingTrack(id)
    })
  }

  private replaceMissingTrack(id: string) {
    const replacement = this.db.prepare(`
      SELECT q.track_id FROM queue_tracks q JOIN tracks t ON t.id = q.track_id
      WHERE t.available = 1
      ORDER BY q.position <= (SELECT position FROM queue_tracks WHERE track_id = ?), q.position LIMIT 1
    `).get(id)?.track_id
    this.db.prepare('UPDATE queue_state SET track_id = ?, seconds = 0 WHERE track_id = ?').run(replacement ?? null, id)
  }

  private querySource({ playlist, search, album }: TrackQuery) {
    const join = playlist ? 'JOIN' : 'LEFT JOIN'
    const from = `FROM tracks t ${join} playlist_tracks pt ON pt.track_id = t.id AND pt.playlist_id = ?
      ${allTracks} ${trackFilters}`
    const albumKey = normalized(album)
    return { from, args: [playlist, normalized(search), albumKey, albumKey] }
  }

  page(query: TrackQuery, offset: number): LibraryPage {
    const { from, args } = this.querySource(query)
    const { total } = this.db.prepare(`SELECT COUNT(*) AS total ${from}`).get(...args) as { total: number }
    const rows = this.db.prepare(`SELECT ${trackColumns} ${from} ${trackOrder} LIMIT ? OFFSET ?`)
      .all(...args, libraryPageSize, offset) as unknown as TrackRecord[]
    return { total, tracks: rows.map(trackView) }
  }

  createPlaylist(name: string): string {
    const id = randomUUID()
    this.db.prepare('INSERT INTO playlists(id, name, name_key) VALUES (?, ?, ?)').run(id, name, normalized(name))
    return id
  }

  renamePlaylist(id: string, name: string) {
    this.db.prepare('UPDATE playlists SET name = ?, name_key = ? WHERE id = ?').run(name, normalized(name), id)
  }

  addTrack(id: string, track: string) {
    this.db.prepare(`
      INSERT INTO playlist_tracks(playlist_id, track_id, position)
      SELECT ?, ?, coalesce(max(position) + 1, 0) FROM playlist_tracks WHERE playlist_id = ?
      ON CONFLICT(playlist_id, track_id) DO NOTHING
    `).run(id, track, id)
  }

  removeTrack(id: string, track: string) {
    this.db.prepare('DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?').run(id, track)
  }

  moveTrack(id: string, track: string, delta: -1 | 1) {
    const position = this.db.prepare('SELECT position FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?')
      .get(id, track)?.position
    if (typeof position !== 'number') return
    const direction = delta === -1 ? '<' : '>'
    const order = delta === -1 ? 'DESC' : 'ASC'
    const other = this.db.prepare(`SELECT track_id, position FROM playlist_tracks
      WHERE playlist_id = ? AND position ${direction} ?
      AND track_id IN (SELECT id FROM tracks WHERE available = 1)
      ORDER BY position ${order} LIMIT 1`).get(id, position)
    if (!other) return
    this.transaction(() => {
      const move = this.db.prepare('UPDATE playlist_tracks SET position = ? WHERE playlist_id = ? AND track_id = ?')
      move.run(other.position, id, track)
      move.run(position, id, other.track_id)
    })
  }

  queue(): LocalQueue {
    const state = this.db.prepare(`
      SELECT ${trackColumns}, s.seconds, s.active, s.shuffle, s.repeat, q.position,
        (SELECT count(*) FROM queue_tracks entries JOIN tracks item ON item.id = entries.track_id
          WHERE item.available = 1) AS length,
        (SELECT count(*) FROM queue_tracks entries JOIN tracks item ON item.id = entries.track_id
          WHERE item.available = 1 AND entries.position < q.position) AS prior
      FROM queue_state s LEFT JOIN tracks t ON t.id = s.track_id LEFT JOIN queue_tracks q ON q.track_id = t.id
    `).get() as unknown as TrackRecord & { seconds: number; active: number; shuffle: number; repeat: RepeatMode; position: number | null; length: number; prior: number }
    const following = state.position === null ? [] : this.db.prepare(`
      SELECT ${trackColumns} FROM queue_tracks q JOIN tracks t ON t.id = q.track_id
      WHERE q.position > ? AND t.available = 1 ORDER BY q.position LIMIT 5
    `).all(state.position) as unknown as TrackRecord[]
    return {
      track: state.id ? trackView(state) : null, following: following.map(trackView), position: state.seconds,
      active: Boolean(state.active), shuffle: Boolean(state.shuffle), repeat: state.repeat, index: state.position === null || !state.available ? -1 : state.prior, length: state.length,
    }
  }

  private setQueue(ids: string[], current: string, shuffle: boolean) {
    const original = new Map(ids.map((id, index) => [id, index]))
    this.db.exec('DELETE FROM queue_tracks')
    const insert = this.db.prepare('INSERT INTO queue_tracks(position, original_position, track_id) VALUES (?, ?, ?)')
    queueOrder(ids, current, shuffle).forEach((id, index) => insert.run(index, original.get(id)!, id))
  }

  play(track: string, query: TrackQuery): LocalQueue {
    const { from, args } = this.querySource(query)
    const ids = this.db.prepare(`SELECT t.id ${from} ${trackOrder}`).all(...args)
      .map(({ id }) => id as string)
    if (!ids.includes(track)) throw new Error('Track unavailable.')
    this.transaction(() => {
      this.setQueue(ids, track, this.queue().shuffle)
      this.db.prepare('UPDATE queue_state SET track_id = ?, seconds = 0, active = 1').run(track)
    })
    return this.queue()
  }

  step(direction: 'next' | 'previous' | 'ended', track: string): LocalQueue & { advanced: boolean } {
    const current = this.queue()
    if (!current.active || current.track?.id !== track) return { ...current, advanced: false }
    const rows = this.db.prepare('SELECT t.id, t.available FROM queue_tracks q JOIN tracks t ON t.id = q.track_id ORDER BY q.position')
      .all() as { id: string; available: number }[]
    const next = nextQueueTrack(rows.map(({id, available}) => ({id, available: Boolean(available)})),
      track, direction, current.repeat)
    if (next || direction === 'ended') {
      this.db.prepare('UPDATE queue_state SET track_id = ?, seconds = 0').run(next ?? track)
    }
    return { ...this.queue(), advanced: next !== undefined }
  }

  selectSingleFile() {
    this.db.exec('UPDATE queue_state SET active = 0')
  }

  position(track: string, seconds: number) {
    this.db.prepare('UPDATE queue_state SET seconds = ? WHERE track_id = ?').run(seconds, track)
  }

  shuffle(enabled: boolean): LocalQueue {
    const current = this.queue()
    if (current.shuffle === enabled) return current
    this.transaction(() => {
      if (current.track) {
        const ids = this.db.prepare('SELECT track_id FROM queue_tracks ORDER BY original_position').all()
          .map(({track_id}) => track_id as string)
        this.setQueue(ids, current.track.id, enabled)
      }
      this.db.prepare('UPDATE queue_state SET shuffle = ?').run(Number(enabled))
    })
    return this.queue()
  }

  repeat(mode: RepeatMode): LocalQueue {
    this.db.prepare('UPDATE queue_state SET repeat = ?').run(mode)
    return this.queue()
  }
}
