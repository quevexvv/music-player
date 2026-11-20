import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { libraryPageSize } from '../../../shared/library'
import type { LibraryCommand, LibraryPage as TrackPage, LibraryState, LibraryTrack, LocalQueue, TrackQuery } from '../../../shared/library'
import styles from './library.module.css'

const copy = {
  title: 'Локальная библиотека',
  addFolder: 'Добавить папку',
  chooseFile: 'Выбрать локальный трек',
  folders: 'Папки',
  queue: 'Очередь',
  playing: 'Текущий трек',
  upcoming: 'Следующие треки',
  scan: 'Обновить',
  cancel: 'Остановить',
  removeFolder: 'Исключить из библиотеки',
  scanning: 'Сканирование…',
  diskUnavailable: 'Папка недоступна',
  scanFailed: 'Сканирование прервано ошибкой',
  failures: 'Не удалось прочитать файлов',
  search: 'Поиск по трекам',
  album: 'Фильтр по альбому',
  playlist: 'Плейлист',
  all: 'Все треки',
  playlistName: 'Название плейлиста',
  create: 'Создать плейлист',
  rename: 'Переименовать',
  add: 'Добавить',
  addTo: 'Добавить в плейлист',
  remove: 'Убрать из плейлиста',
  up: 'Выше',
  down: 'Ниже',
  list: 'Список',
  grid: 'Сетка',
  empty: 'В библиотеке пока нет треков. Добавьте папку с музыкой.',
  emptyResults: 'Треки не найдены.',
  loading: 'Загрузка библиотеки…',
  failed: 'Не удалось выполнить действие. Проверьте доступность папки или название плейлиста и повторите попытку.',
  retry: 'Повторить',
  unknownArtist: 'Неизвестный исполнитель',
  missing: 'Файл недоступен',
  previous: 'Предыдущая страница',
  next: 'Следующая страница',
}

interface Props {
  disabled: boolean
  queue?: LocalQueue
  chooseFile: () => void
  play: (track: string, query: TrackQuery) => void
}

const initialQuery: TrackQuery = { search: '', album: '', playlist: '' }

function Artwork({ url }: { url: string | null }) {
  const [failed, setFailed] = useState(false)
  return url && !failed
    ? <img className={styles.artwork} src={url} alt="" loading="lazy" onError={() => setFailed(true)} />
    : <span aria-hidden="true" className={styles.artwork}>♪</span>
}

export function LibraryPage({ disabled, queue, chooseFile, play }: Props) {
  const [library, setLibrary] = useState<LibraryState>()
  const [results, setResults] = useState<{ page: TrackPage; query: TrackQuery; offset: number }>()
  const [query, setQuery] = useState(initialQuery)
  const [appliedQuery, setAppliedQuery] = useState(initialQuery)
  const [offset, setOffset] = useState(0)
  const [revision, setRevision] = useState(0)
  const [grid, setGrid] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [playlistName, setPlaylistName] = useState('')
  const [target, setTarget] = useState('')
  const [adding, setAdding] = useState<string>()
  const page = results?.query === appliedQuery && results.offset === offset ? results.page : undefined
  const canReorder = !appliedQuery.search.trim() && !appliedQuery.album.trim()

  const refresh = () => setRevision((value) => value + 1)
  useEffect(() => window.vkMusic.onLibraryChanged(() => setRevision((value) => value + 1)), [])
  useEffect(() => {
    let current = true
    void window.vkMusic.commandLibrary({ type: 'state' }).then((value) => {
      if (current) setLibrary(value)
    }).catch(() => {
      if (current) setLoadFailed(true)
    })
    return () => { current = false }
  }, [revision])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedQuery(query)
      setOffset(0)
    }, 150)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    let current = true
    void window.vkMusic.commandLibrary({ type: 'page', query: appliedQuery, offset }).then((value) => {
      if (!current) return
      if (offset && offset >= value.total) {
        setOffset(Math.max(0, Math.ceil(value.total / libraryPageSize) - 1) * libraryPageSize)
      } else {
        setResults({ page: value, query: appliedQuery, offset })
        setLoadFailed(false)
      }
    }).catch(() => {
      if (current) setLoadFailed(true)
    })
    return () => { current = false }
  }, [appliedQuery, offset, revision])

  async function change(command: LibraryCommand) {
    setBusy(true)
    setFailed(false)
    try {
      const result = await window.vkMusic.commandLibrary(command)
      if (command.type === 'create-playlist' && typeof result === 'string') {
        setQuery((value) => ({ ...value, playlist: result }))
        setPlaylistName('')
      }
      if (command.type === 'rename-playlist') setPlaylistName('')
      if (command.type === 'add-track') setAdding(undefined)
      refresh()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void change({ type: 'create-playlist', name: playlistName })
  }

  function renderTrack(track: LibraryTrack, index: number) {
    return (
      <li key={track.id} className={styles.track} data-active={queue?.track?.id === track.id || undefined}>
        <button className={styles.trackButton} type="button" disabled={disabled || !track.available}
          onClick={() => play(track.id, appliedQuery)}>
          <Artwork key={track.artwork ?? 'none'} url={track.artwork} />
          <span className={styles.trackText}>
            <strong title={track.title}>{track.title}</strong>
            <span>{[track.artist || copy.unknownArtist, track.album].filter(Boolean).join(' / ')}</span>
            {!track.available && <span>{copy.missing}</span>}
          </span>
        </button>
        {appliedQuery.playlist ? (
          <div className={styles.rowActions}>
            {canReorder && (
              <>
                <button type="button" disabled={busy || offset + index === 0} onClick={() => void change({
                  type: 'move-track', id: appliedQuery.playlist, track: track.id, delta: -1,
                })}>{copy.up}</button>
                <button type="button" disabled={busy || offset + index + 1 >= (page?.total ?? 0)} onClick={() => void change({
                  type: 'move-track', id: appliedQuery.playlist, track: track.id, delta: 1,
                })}>{copy.down}</button>
              </>
            )}
            <button type="button" disabled={busy} onClick={() => void change({
              type: 'remove-track', id: appliedQuery.playlist, track: track.id,
            })}>{copy.remove}</button>
          </div>
        ) : Boolean(library?.playlists.length) && (
          adding === track.id ? (
            <div className={styles.rowActions}>
              <select aria-label={copy.playlist} value={target} onChange={(event) => setTarget(event.target.value)}>
                <option value="">{copy.playlist}</option>
                {library?.playlists.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
              </select>
              <button type="button" disabled={busy || !target} onClick={() => void change({
                type: 'add-track', id: target, track: track.id,
              })}>{copy.add}</button>
            </div>
          ) : <button type="button" onClick={() => setAdding(track.id)}>{copy.addTo}</button>
        )}
      </li>
    )
  }

  return (
    <div className={styles.library}>
      <div className={styles.heading}>
        <h2>{copy.title}</h2>
        <div className={styles.rowActions}>
          <button className={styles.addFolder} type="button" disabled={busy}
            onClick={() => void change({ type: 'add-folder' })}>{copy.addFolder}</button>
          <button type="button" disabled={disabled} onClick={chooseFile}>{copy.chooseFile}</button>
        </div>
      </div>
      {!!library?.folders.length && (
        <details className={styles.folders}>
          <summary>{copy.folders} ({library.folders.length})</summary>
          <ul>
            {library.folders.map(({ id, name, state, errors }) => (
              <li key={id}>
                <span>{name}</span>
                <span>{state === 'scanning' ? copy.scanning : state === 'unavailable' ? copy.diskUnavailable
                  : state === 'error' ? copy.scanFailed : errors > 0 ? `${copy.failures} — ${errors}` : ''}</span>
                <div className={styles.rowActions}>
                  {state === 'scanning'
                    ? <button type="button" onClick={() => void change({ type: 'cancel-scan', id })}>{copy.cancel}</button>
                    : <button type="button" disabled={busy} onClick={() => void change({ type: 'scan', id })}>{copy.scan}</button>}
                  <button type="button" disabled={busy} onClick={() => void change({ type: 'remove-folder', id })}>{copy.removeFolder}</button>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
      {(failed || loadFailed) && <p role="alert">{copy.failed} <button type="button" onClick={() => {
        setFailed(false)
        refresh()
      }}>{copy.retry}</button></p>}
      <div className={styles.filters}>
        <input type="search" value={query.search} maxLength={500} aria-label={copy.search} placeholder={copy.search}
          onChange={(event) => setQuery({ ...query, search: event.target.value })} />
        <input type="search" value={query.album} maxLength={500} aria-label={copy.album} placeholder={copy.album}
          onChange={(event) => setQuery({ ...query, album: event.target.value })} />
        <select aria-label={copy.playlist} value={query.playlist} onChange={(event) => setQuery({ ...query, playlist: event.target.value })}>
          <option value="">{copy.all}</option>
          {library?.playlists.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
        </select>
        <div className={styles.rowActions}>
          <button type="button" aria-pressed={!grid} onClick={() => setGrid(false)}>{copy.list}</button>
          <button type="button" aria-pressed={grid} onClick={() => setGrid(true)}>{copy.grid}</button>
        </div>
      </div>
      <form className={styles.rowActions} onSubmit={create}>
        <input value={playlistName} maxLength={100} aria-label={copy.playlistName} placeholder={copy.playlistName}
          onChange={(event) => setPlaylistName(event.target.value)} />
        <button disabled={busy || !playlistName.trim()}>{copy.create}</button>
        {query.playlist && <button type="button" disabled={busy || !playlistName.trim()} onClick={() => void change({
          type: 'rename-playlist', id: query.playlist, name: playlistName,
        })}>{copy.rename}</button>}
      </form>
      <p role="status" className={styles.status}>
        {library?.folders.some(({ state }) => state === 'scanning') ? copy.scanning :
          !page && !loadFailed ? copy.loading : page?.total === 0
            ? (library?.folders.length || appliedQuery.playlist ? copy.emptyResults : copy.empty) : ''}
      </p>
      <div className={queue?.track ? styles.withQueue : undefined}>
        <div>
          {!!page?.tracks.length && <ul className={grid ? styles.grid : styles.list}>{page.tracks.map(renderTrack)}</ul>}
          {(page?.total ?? 0) > libraryPageSize && (
            <div className={styles.rowActions}>
              <button type="button" disabled={!offset} onClick={() => setOffset(offset - libraryPageSize)}>{copy.previous}</button>
              <span>{offset + 1}–{offset + (page?.tracks.length ?? 0)} / {page?.total}</span>
              <button type="button" disabled={offset + libraryPageSize >= (page?.total ?? 0)}
                onClick={() => setOffset(offset + libraryPageSize)}>{copy.next}</button>
            </div>
          )}
        </div>
        {queue?.track && (
          <aside className={styles.queue} aria-label={copy.queue}>
            <h3>{copy.queue} ({queue.length})</h3>
            <p>{copy.playing}</p>
            <div className={styles.currentQueueTrack}>
              <Artwork key={queue.track.artwork ?? 'none'} url={queue.track.artwork} />
              <strong>{queue.track.title}</strong>
            </div>
            {queue.following.length > 0 && (
              <>
                <p>{copy.upcoming}</p>
                <ol>
                  {queue.following.map((track) => (
                    <li key={track.id}>
                      <span>{track.title}</span>
                      {!track.available && <small>{copy.missing}</small>}
                    </li>
                  ))}
                </ol>
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}
