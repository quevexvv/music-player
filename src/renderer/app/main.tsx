import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Theme } from '../../shared/appearance'
import { trackAudioUrl } from '../../shared/library'
import { LibraryPage } from '../pages/library/LibraryPage'
import { useLocalQueue } from '../pages/library/useLocalQueue'
import type { LocalTrack } from '../../shared/local-track'
import { vkCollectionKeys } from '../../shared/vk-collections'
import type { VkCollectionTarget } from '../../shared/vk-collections'
import type { VkMixFailure, VkMusicCommand, VkMusicResult } from '../../shared/vk-music'
import type { AppBridge } from '../../shared/app-bridge'
import type { VkAddTrackResult, VkDiagnostics, VkSaveResult, VkSessionMode, VkTrackMembership, VkViewCommand } from '../../shared/vk-view'
import { AppearanceSettings } from '../features/appearance/AppearanceSettings'
import { defaultTheme, readTheme, themeStorageKey, themeTokens } from '../features/appearance/theme'
import styles from './shell.module.css'

const sections = ['online', 'offline', 'downloads', 'settings'] as const
type Section = typeof sections[number]
type ViewAction = Extract<VkViewCommand, 'open' | 'close' | 'logout'>
type AudioAction = Extract<VkViewCommand, 'use-local-audio' | 'use-vk-audio'>
type OnlineAction = Extract<VkViewCommand, 'use-native-view' | 'use-integrated-view' | 'retry'>

declare global {
  interface Window {
    vkMusic: AppBridge
  }
}

const copy = {
  title: 'VK Music',
  navigation: 'Разделы',
  sections: { online: 'Онлайн', offline: 'Офлайн', downloads: 'Загрузки', settings: 'Настройки' },
  downloads: 'Сохранить текущий трек можно в разделе «Онлайн».',
  settings: 'Сеанс VK',
  appearanceError: 'Не удалось сохранить оформление.',
  open: 'Открыть VK Музыку',
  close: 'Закрыть VK Музыку',
  logout: 'Выйти из VK',
  mix: 'VK Микс',
  mixPlay: 'Запустить Микс',
  mixPause: 'Приостановить Микс',
  mixWaiting: 'Подтверждаем действие…',
  mixUnavailable: 'Микс недоступен',
  mixSettings: 'Настройки микса',
  mixSettingsWaiting: 'Открываем настройки…',
  mixSettingsUnavailable: 'Настройки недоступны',
  mixUnconfirmed: 'VK не подтвердил действие. Проверьте плеер на странице.',
  mixSettingsUnconfirmed: 'VK не подтвердил открытие настроек. Проверьте панель на странице.',
  nativeView: 'Обычный вид VK',
  integratedView: 'Панель приложения',
  retry: 'Повторить загрузку',
  retrying: 'Загружаем VK…',
  adapterUnavailable: 'Панель не получила данные. Управление доступно на странице VK.',
  wrongPage: 'Откройте музыкальный раздел на странице VK.',
  siteUnavailable: 'Страница VK недоступна.',
  viewFailed: 'Не удалось переключить вид VK.',
  diagnostics: 'Диагностика VK',
  diagnosticsUnavailable: 'Версии недоступны.',
  diagnosticsClear: 'Нет зарегистрированных ошибок VK.',
  appVersion: 'Версия приложения',
  electronVersion: 'Версия Electron',
  collections: 'Обзор и вид VK',
  collection: {
    overview: 'Обзор VK', forYou: 'Для вас', discoveries: 'Открытия', newReleases: 'Новинки',
    dailyPlaylists: 'Плейлисты дня', genres: 'Жанры',
  },
  collectionWaiting: 'Открываем раздел…',
  collectionUnavailable: 'Переход недоступен. Откройте раздел на странице VK.',
  save: 'Сохранить трек',
  saving: 'Сохраняем…',
  saved: 'Трек сохранён',
  savedWithoutArtwork: 'Трек сохранён. Обложка недоступна.',
  savedWithIncompleteMetadata: 'Трек сохранён. Метаданные неполные.',
  saveUnavailable: 'Трек недоступен для сохранения',
  saveFailed: 'Не удалось сохранить трек',
  trackMembership: 'В моей музыке',
  addTrack: 'Добавить в мою музыку',
  removeTrack: 'Убрать из моей музыки',
  changingMembership: 'Обновляем мою музыку…',
  addTrackResult: {
    added: 'Трек добавлен в мою музыку ВКонтакте',
    'already-added': 'Трек уже есть в моей музыке ВКонтакте',
    removed: 'Трек убран из моей музыки ВКонтакте',
    unconfirmed: 'ВКонтакте пока не подтвердил изменение',
    unavailable: 'Действие для текущего трека недоступно',
  },
  localPlayback: 'Локальный трек',
  localUnavailable: 'Файл недоступен.',
  fileSelectionFailed: 'Не удалось открыть выбранный файл.',
  queueFailed: 'Не удалось продолжить локальное воспроизведение.',
  previous: 'Предыдущий',
  next: 'Следующий',
  shuffle: 'Перемешать',
  repeat: 'Повтор',
  repeatModes: { off: 'Без повтора', all: 'Вся очередь', one: 'Один трек' },
  checking: 'Проверяем возможность сохранения входа.',
  persistent: 'Вход в VK сохраняется между запусками.',
  temporary: 'Текущий вход в VK действует до завершения приложения.',
  openError: 'Не удалось открыть VK Музыку. Проверьте подключение и попробуйте ещё раз.',
  closeError: 'Не удалось переключить звук. Повторите попытку.',
  useLocalAudio: 'Включить офлайн-воспроизведение',
  useVkAudio: 'Включить звук VK',
  logoutError: 'Не удалось очистить сеанс VK. Повторите выход или перезапустите приложение.',
  savedSessionUnavailable: 'Временный сеанс закрыт. Для выхода из сохранённого сеанса откройте системное хранилище и перезапустите приложение.',
}

function App() {
  const [theme, setTheme] = useState(() => {
    try {
      return readTheme(localStorage.getItem(themeStorageKey))
    } catch {
      return defaultTheme
    }
  })
  const [appearanceError, setAppearanceError] = useState(false)
  const appearanceEdits = useRef(0)
  useEffect(() => {
    void window.vkMusic.getAppearance().then(async (saved) => {
      if (appearanceEdits.current) return
      if (saved) {
        setTheme(saved)
      } else {
        const previous = localStorage.getItem(themeStorageKey)
        if (!previous) return
        const migrated = await window.vkMusic.saveAppearance(readTheme(previous), true)
        if (!appearanceEdits.current) setTheme(migrated)
      }
      localStorage.removeItem(themeStorageKey)
    }).catch(() => setAppearanceError(true))
  }, [])
  useLayoutEffect(() => {
    for (const [key, value] of Object.entries(themeTokens(theme))) {
      document.documentElement.style.setProperty(key, value)
    }
  }, [theme])

  function changeAppearance(next: Theme) {
    const edit = ++appearanceEdits.current
    setTheme(next)
    setAppearanceError(false)
    void window.vkMusic.saveAppearance(next).catch(() => {
      if (edit === appearanceEdits.current) setAppearanceError(true)
    })
  }

  const [section, setSection] = useState<Section>('offline')
  const [open, setOpen] = useState(false)
  const [hasSession, setHasSession] = useState(false)
  const [pending, setPending] = useState<ViewAction | AudioAction | OnlineAction | null>(null)
  const [error, setError] = useState('')
  const [playbackError, setPlaybackError] = useState(false)
  const [sessionMode, setSessionMode] = useState<VkSessionMode>()
  const [vkMusic, setVkMusic] = useState<VkMusicResult>()
  const [inspectionCodes, setInspectionCodes] = useState<string[]>([])
  const [versions, setVersions] = useState<VkDiagnostics>()
  const [nativeMode, setNativeMode] = useState(false)
  const [onlineError, setOnlineError] = useState('')
  const [mixPending, setMixPending] = useState<Exclude<VkMusicCommand, 'inspect'>>()
  const [unavailableMix, setUnavailableMix] = useState<{ command: VkMusicCommand; failure: VkMixFailure }>()
  const [collectionPending, setCollectionPending] = useState(false)
  const [collectionUnavailable, setCollectionUnavailable] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveResult, setSaveResult] = useState<VkSaveResult>()
  const [addingTrack, setAddingTrack] = useState(false)
  const [addTrackResult, setAddTrackResult] = useState<VkAddTrackResult>()
  const [membership, setMembership] = useState<VkTrackMembership>()
  const [track, setTrack] = useState<LocalTrack | null>(null)
  const [trackPending, setTrackPending] = useState(true)
  const [trackUnavailable, setTrackUnavailable] = useState(false)
  const [trackSelectFailed, setTrackSelectFailed] = useState(false)
  const audio = useRef<HTMLAudioElement>(null)
  const queue = useLocalQueue()
  const [localBlocked, setLocalBlocked] = useState(false)
  const request = useRef(0)
  const visible = open || pending === 'open'

  const suspendLocal = useRef(queue.suspend)
  suspendLocal.current = queue.suspend
  const queueTrackId = useRef(queue.current?.id)
  queueTrackId.current = queue.current?.id
  useEffect(() => window.vkMusic.onStopLocalPlayback(() => {
    setLocalBlocked(true)
    const element = audio.current
    if (!element) return true
    suspendLocal.current(element, queueTrackId.current)
    element.pause()
    element.removeAttribute('src')
    element.load()
    return element.paused
  }), [])
  useEffect(() => {
    const flush = () => {
      if (audio.current) suspendLocal.current(audio.current, queueTrackId.current)
    }
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [])

  useEffect(() => window.vkMusic.onVkMusicChanged(result => {
    setVkMusic(result)
    if (!result) return
    const { failure, state: { controls } } = result
    setInspectionCodes(failure ? [`VK-VIEW-${failure}`] : [
      ...(controls.mix ? [`VKM-${controls.mix}`] : []),
      ...(controls.settings ? [`VKS-${controls.settings}`] : []),
    ])
  }), [])

  useLayoutEffect(() => {
    const showing = section === 'online' && visible
    void window.vkMusic.commandVkView(showing ? 'show' : 'hide').catch(() => {
      if (showing) setOnlineError(copy.viewFailed)
    })
  }, [section, visible])

  useEffect(() => {
    const viewRequest = request.current
    void window.vkMusic.commandVkView('view-state').then(state => {
      if (request.current !== viewRequest) return
      setOpen(state.open)
      setHasSession(state.open)
      setNativeMode(state.nativeMode)
      setLocalBlocked(state.playbackEnabled)
    }).catch(() => {})
    void window.vkMusic.commandVkView('status')
      .then(setSessionMode)
      .catch(() => setSessionMode('temporary'))
    void window.vkMusic.commandVkView('diagnostics').then(setVersions).catch(() => {})
    void window.vkMusic.commandLocalTrack('current')
      .then(setTrack)
      .catch(() => setTrackUnavailable(true))
      .finally(() => setTrackPending(false))
  }, [])

  useEffect(() => {
    if (!open || section !== 'online' || addingTrack || nativeMode) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function refresh() {
      const next = await window.vkMusic.getVkTrackMembership().catch(() => undefined)
      if (stopped) return
      setMembership(next)
      timer = setTimeout(() => void refresh(), 1000)
    }
    void refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [open, section, addingTrack, nativeMode])

  async function changeView(command: ViewAction) {
    const currentRequest = ++request.current
    setVkMusic(undefined)
    setInspectionCodes([])
    setNativeMode(false)
    setOnlineError('')
    setMixPending(undefined)
    setUnavailableMix(undefined)
    setCollectionPending(false)
    setCollectionUnavailable(false)
    setSaveResult(undefined)
    setAddingTrack(false)
    setAddTrackResult(undefined)
    setMembership(undefined)
    setPlaybackError(false)
    setPending(command)
    if (command === 'open') {
      setHasSession(true)
    }
    setError('')
    try {
      const notice = await window.vkMusic.commandVkView(command)
      if (currentRequest !== request.current) return
      setOpen(command === 'open')
      if (command !== 'open') setLocalBlocked(false)
      if (command === 'logout') setHasSession(false)
      if (notice === 'saved-session-unavailable') setError(copy.savedSessionUnavailable)
    } catch {
      if (currentRequest !== request.current) return
      if (command === 'open') {
        setInspectionCodes(['VK-VIEW-open-failed'])
        const released = await window.vkMusic.commandVkView('close').then(() => true, () => false)
        if (currentRequest !== request.current) return
        if (released) setLocalBlocked(false)
      }
      setOpen(false)
      setError(command === 'logout' ? copy.logoutError : command === 'close' ? copy.closeError : copy.openError)
    } finally {
      if (currentRequest === request.current) setPending(null)
    }
  }

  async function changeOnlineView(command: OnlineAction) {
    const viewRequest = request.current
    setPending(command)
    setOnlineError('')
    try {
      await window.vkMusic.commandVkView(command)
      if (viewRequest === request.current && command !== 'retry') setNativeMode(command === 'use-native-view')
    } catch {
      if (viewRequest === request.current) setOnlineError(command === 'retry' ? copy.siteUnavailable : copy.viewFailed)
    } finally {
      if (viewRequest === request.current) setPending(null)
    }
  }

  function navigate(next: Section) {
    if ((section === 'online') !== (next === 'online')) {
      setMembership(undefined)
    }
    setSection(next)
  }

  async function switchAudio(command: AudioAction) {
    setPending(command)
    setPlaybackError(false)
    try {
      await window.vkMusic.commandVkView(command)
      setLocalBlocked(command === 'use-vk-audio')
      return true
    } catch {
      setPlaybackError(true)
      return false
    } finally {
      setPending(null)
    }
  }

  async function chooseLocalTrack() {
    setTrackPending(true)
    setTrackSelectFailed(false)
    try {
      const selected = await window.vkMusic.commandLocalTrack('select')
      if (selected?.url && selected.url !== track?.url) {
        if (audio.current) queue.suspend(audio.current, queue.current?.id)
        queue.setUseLegacy(true)
      }
      setTrack(selected)
      setTrackUnavailable(false)
    } catch {
      setTrackSelectFailed(true)
    } finally {
      setTrackPending(false)
    }
  }

  async function changeMix(command: Exclude<VkMusicCommand, 'inspect'>) {
    const viewRequest = request.current
    setMixPending(command)
    setUnavailableMix(undefined)
    try {
      const result = await window.vkMusic.commandVkMusic(command)
      if (request.current === viewRequest) {
        if (result.failure) setUnavailableMix({ command, failure: result.failure })
      }
    } catch {
      if (request.current === viewRequest) setUnavailableMix({ command, failure: 'ipc' })
    } finally {
      if (request.current === viewRequest) setMixPending(undefined)
    }
  }

  async function openCollection(target: VkCollectionTarget) {
    const viewRequest = request.current
    setCollectionPending(true)
    setCollectionUnavailable(false)
    const mode = await window.vkMusic.openVkCollection(target).catch(() => 'unavailable')
    if (request.current === viewRequest) {
      setCollectionUnavailable(mode === 'unavailable')
      setCollectionPending(false)
    }
  }

  async function saveTrack() {
    const viewRequest = request.current
    setSaving(true)
    setSaveResult(undefined)
    setAddTrackResult(undefined)
    try {
      const result = await window.vkMusic.saveVkTrack()
      if (request.current === viewRequest) setSaveResult(result)
    } catch {
      if (request.current === viewRequest) setSaveResult('failed')
    } finally {
      setSaving(false)
    }
  }

  async function toggleTrackMembership() {
    const viewRequest = request.current
    setAddingTrack(true)
    setSaveResult(undefined)
    setAddTrackResult(undefined)
    try {
      const current = await window.vkMusic.getVkTrackMembership().catch(() => undefined)
      if (request.current !== viewRequest) return
      const result = current?.added
        ? await window.vkMusic.removeVkTrack(current.trackKey)
        : await window.vkMusic.addVkTrack()
      if (request.current !== viewRequest) return
      const updated = await window.vkMusic.getVkTrackMembership().catch(() => undefined)
      if (request.current === viewRequest) {
        setMembership(updated)
        setAddTrackResult(result)
      }
    } catch {
      if (request.current === viewRequest) setAddTrackResult('unavailable')
    } finally {
      if (request.current === viewRequest) setAddingTrack(false)
    }
  }

  const current = queue.current
  const playerName = current?.title ?? track?.name
  const playerUrl = current ? current.available ? trackAudioUrl(current.id) : null : trackUnavailable ? null : track?.url
  const [failedAudio, setFailedAudio] = useState<string>()
  const audioKey = `${playerUrl ?? ''}/${queue.playback.revision}`

  const saveStatus = saveResult === 'saved' ? copy.saved
    : saveResult === 'saved-without-artwork' ? copy.savedWithoutArtwork
    : saveResult === 'saved-with-incomplete-metadata' ? copy.savedWithIncompleteMetadata
    : saveResult === 'unavailable' ? copy.saveUnavailable : saveResult === 'failed' ? copy.saveFailed : ''
  const music = vkMusic?.state
  const mixStatus = mixPending === 'toggle-mix' ? copy.mixWaiting : mixPending ? copy.mixSettingsWaiting
    : unavailableMix?.command === 'toggle-mix' ? copy.mixUnconfirmed
    : unavailableMix ? copy.mixSettingsUnconfirmed : ''
  const mixLabel = !localBlocked ? copy.useVkAudio : music?.mix === 'playing' ? copy.mixPause
    : music?.mix === 'paused' ? copy.mixPlay : music?.mix === 'unavailable' ? copy.mixUnavailable : copy.mix
  const siteUnavailable = vkMusic?.failure === 'site-unavailable'
  const onlineStatus = pending === 'retry' ? copy.retrying : siteUnavailable ? copy.siteUnavailable : onlineError ||
    (nativeMode ? '' : vkMusic?.failure === 'wrong-page' ? copy.wrongPage
      : vkMusic?.failure ? copy.adapterUnavailable : '')
  const collectionStatus = collectionPending ? copy.collectionWaiting : collectionUnavailable ? copy.collectionUnavailable : ''
  const diagnosticCodes = Array.from(new Set([
    ...inspectionCodes,
    ...(unavailableMix ? [`${unavailableMix.command === 'toggle-mix' ? 'VKM' : 'VKS'}-${unavailableMix.failure}`] : []),
    ...(collectionUnavailable ? ['VKC-unavailable'] : []),
  ]))

  return (
    <>
      <header className={styles.header}>
        <div className={styles.navigation}>
          <h1>{copy.title}</h1>
          <nav aria-label={copy.navigation}>
            {sections.map((item) => (
              <button key={item} type="button" aria-current={section === item ? 'page' : undefined}
                onClick={() => navigate(item)}>
                {copy.sections[item]}
              </button>
            ))}
          </nav>
        </div>
        {section === 'online' && visible && (
          <div className={styles.actions}>
            <button type="button" disabled={pending !== null && pending !== 'open' && pending !== 'retry'}
              onClick={() => void changeView('close')}>
              {copy.close}
            </button>
            {nativeMode && !siteUnavailable && pending !== 'retry' && (
              <button type="button" disabled={!open || pending !== null}
                onClick={() => void changeOnlineView('use-integrated-view')}>{copy.integratedView}</button>
            )}
            {(siteUnavailable || pending === 'retry') && (
              <button type="button" disabled={pending !== null} onClick={() => void changeOnlineView('retry')}>{copy.retry}</button>
            )}
            {nativeMode && !siteUnavailable && !localBlocked && (
              <button type="button" disabled={pending !== null}
                onClick={() => void switchAudio('use-vk-audio')}>{copy.useVkAudio}</button>
            )}
            {!nativeMode && !siteUnavailable && pending !== 'retry' && <>
              <button
                type="button"
                disabled={pending !== null || Boolean(mixPending) || (localBlocked && music?.controls.mix !== null)}
                onClick={() => void (localBlocked ? changeMix('toggle-mix') : switchAudio('use-vk-audio'))}
              >
                {mixLabel}
              </button>
              <button
                type="button"
                aria-expanded={music?.mixSettingsOpen ?? false}
                disabled={pending !== null || Boolean(mixPending) || music?.controls.settings !== null || music.mixSettingsOpen}
                onClick={() => void changeMix('open-mix-settings')}
              >
                {music?.controls.settings ? copy.mixSettingsUnavailable : copy.mixSettings}
              </button>
              <button type="button" disabled={!open || !localBlocked || pending !== null || saving || addingTrack} onClick={() => void saveTrack()}>
                {saving ? copy.saving : copy.save}
              </button>
              <button type="button" aria-pressed={membership?.added ?? false}
                title={membership?.added ? copy.removeTrack : copy.addTrack}
                disabled={!open || pending !== null || saving || addingTrack} onClick={() => void toggleTrackMembership()}>
                {copy.trackMembership}
              </button>
              <span className={styles.saveStatus} role="status">
                {playbackError ? copy.closeError : addingTrack ? copy.changingMembership :
                  addTrackResult ? copy.addTrackResult[addTrackResult] : saveStatus}
              </span>
            </>}
            {nativeMode && (
              <span className={`${styles.saveStatus} ${styles.onlineStatus}`} role="status">
                {playbackError ? copy.closeError : onlineStatus}
              </span>
            )}
          </div>
        )}
        {section === 'online' && visible && !nativeMode && (
          <nav className={`${styles.actions} ${styles.collections}`} aria-label={copy.collections}>
            <button type="button" disabled={!open || pending !== null}
              onClick={() => void changeOnlineView('use-native-view')}>{copy.nativeView}</button>
            <span className={`${styles.saveStatus} ${styles.onlineStatus}`} role="status">
              {onlineStatus || mixStatus || collectionStatus}
            </span>
            {!siteUnavailable && pending !== 'retry' && <>
              <button type="button" disabled={!open || pending !== null || collectionPending}
                onClick={() => void openCollection('overview')}>{copy.collection.overview}</button>
              {vkCollectionKeys.filter(key => music && music.collections[key] !== 'unavailable').map(key => (
                <button key={key} type="button" disabled={pending !== null || collectionPending}
                  onClick={() => void openCollection(key)}>{copy.collection[key]}</button>
              ))}
            </>}
          </nav>
        )}
      </header>
      <main className={styles.content} hidden={section === 'online' && visible}>
        {section === 'online' && (
          <section>
            <h2>{copy.sections.online}</h2>
            <button className={styles.primary} type="button" disabled={pending !== null || trackPending}
              onClick={() => void changeView('open')}>{error === copy.openError ? copy.retry : copy.open}</button>
            <p role="status">{error || copy[sessionMode ?? 'checking']}</p>
          </section>
        )}
        <section className={styles.librarySection} hidden={section !== 'offline'}>
          <LibraryPage disabled={trackPending || pending !== null || !queue.loaded || queue.busy}
            queue={current ? queue.queue : undefined} chooseFile={() => void chooseLocalTrack()}
            play={(id, query) => {
              setFailedAudio(undefined)
              void queue.play(id, query, localBlocked ? () => switchAudio('use-local-audio') : undefined)
            }} />
          {localBlocked && playerUrl && (
            <button type="button" disabled={pending !== null}
              onClick={() => void switchAudio('use-local-audio')}>{copy.useLocalAudio}</button>
          )}
          {trackUnavailable && <p role="status">{copy.localUnavailable}</p>}
          {trackSelectFailed && <p role="alert">{copy.fileSelectionFailed}</p>}
          {queue.failed && !playerName && <p role="status">{copy.queueFailed}</p>}
          {playbackError && <p role="status">{copy.closeError}</p>}
        </section>
        {section === 'downloads' && (
          <section>
            <h2>{copy.sections.downloads}</h2>
            <p>{copy.downloads}</p>
          </section>
        )}
        {section === 'settings' && (
          <div className={styles.settings}>
            <div>
              <AppearanceSettings theme={theme} onChange={changeAppearance} />
              {appearanceError && <p role="status">{copy.appearanceError}</p>}
            </div>
            <section className={styles.session}>
              <h2>{copy.settings}</h2>
              <p role="status">{error || copy[sessionMode ?? 'checking']}</p>
              <button type="button" disabled={pending !== null || (!hasSession && sessionMode !== 'persistent')}
                onClick={() => void changeView('logout')}>{copy.logout}</button>
              <details className={styles.diagnostics}>
                <summary>{copy.diagnostics}</summary>
                {versions ? <dl>
                  <dt>{copy.appVersion}</dt><dd>{versions.appVersion}</dd>
                  <dt>{copy.electronVersion}</dt><dd>{versions.electronVersion}</dd>
                </dl> : <p>{copy.diagnosticsUnavailable}</p>}
                {diagnosticCodes.length ? <ul>
                  {diagnosticCodes.map(code => <li key={code}><code>{code}</code></li>)}
                </ul> : <p>{copy.diagnosticsClear}</p>}
              </details>
            </section>
          </div>
        )}
      </main>
      {playerName && (
        <footer className={styles.player} hidden={section === 'online' && visible} aria-label={copy.localPlayback}>
          <div className={styles.playerContent}>
            <p>{playerName}
              {current && queue.queue && queue.queue.index >= 0 ? ` (${queue.queue.index + 1}/${queue.queue.length})` : ''}
            </p>
            {current && queue.queue && (
              <div className={styles.queueControls}>
                <button type="button" disabled={queue.busy || localBlocked} onClick={() => void queue.step('previous')}>
                  {copy.previous}
                </button>
                <button type="button" disabled={queue.busy || localBlocked} onClick={() => void queue.step('next')}>
                  {copy.next}
                </button>
                <button type="button" disabled={queue.busy} aria-pressed={queue.queue.shuffle}
                  onClick={() => void queue.act({ type: 'shuffle', enabled: !queue.queue?.shuffle })}>{copy.shuffle}</button>
                <select aria-label={copy.repeat} disabled={queue.busy} value={queue.queue.repeat}
                  onChange={(event) => {
                    const mode = event.target.value
                    if (mode === 'off' || mode === 'all' || mode === 'one') void queue.act({ type: 'repeat', mode })
                  }}>
                  {Object.entries(copy.repeatModes).map(([value, label]) =>
                    <option value={value} key={value}>{label}</option>)}
                </select>
              </div>
            )}
            {playerUrl && !localBlocked && (
              <audio key={audioKey} ref={audio} controls preload="metadata" src={playerUrl} aria-label={copy.localPlayback}
                onLoadedMetadata={(event) => {
                  setFailedAudio((failed) => failed === audioKey ? undefined : failed)
                  if (current) queue.resume(event.currentTarget, queue.playback.revision)
                }}
                onTimeUpdate={(event) => queue.remember(event.currentTarget, current?.id)}
                onPause={(event) => {
                  if (!event.currentTarget.ended) queue.remember(event.currentTarget, current?.id, true)
                }}
                onSeeked={(event) => queue.remember(event.currentTarget, current?.id, true)}
                onEnded={() => { if (current && !localBlocked) void queue.step('ended') }}
                onError={() => setFailedAudio(audioKey)} />
            )}
            {(!playerUrl || failedAudio === audioKey || queue.failed) &&
              <p role="status">{queue.failed ? copy.queueFailed : copy.localUnavailable}</p>}
          </div>
        </footer>
      )}
    </>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing renderer root')

createRoot(root).render(<App />)
