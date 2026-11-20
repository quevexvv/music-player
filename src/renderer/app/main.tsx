import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { LocalTrack } from '../../shared/local-track'
import type { VkMusicCommand } from '../../shared/vk-music'
import type { AppBridge } from '../../shared/app-bridge'
import type { VkSaveResult, VkSessionMode, VkViewCommand } from '../../shared/vk-view'
import { AppearanceSettings } from '../features/appearance/AppearanceSettings'
import { defaultTheme, readTheme, themeStorageKey, themeTokens } from '../features/appearance/theme'
import styles from './shell.module.css'

const sections = ['online', 'offline', 'downloads', 'settings'] as const
type Section = typeof sections[number]
type ViewAction = Extract<VkViewCommand, 'open' | 'close' | 'logout'>
type AudioAction = Extract<VkViewCommand, 'use-local-audio' | 'use-vk-audio'>

declare global {
  interface Window {
    vkMusic: AppBridge
  }
}

const copy = {
  title: 'VK Music',
  navigation: 'Разделы',
  sections: { online: 'Онлайн', offline: 'Офлайн', downloads: 'Загрузки', settings: 'Настройки' },
  library: 'Локальная библиотека',
  noTrack: 'Выберите M4A или MP3, чтобы слушать музыку без сети.',
  downloads: 'Сохранить текущий трек можно в разделе «Онлайн».',
  settings: 'Сеанс VK',
  open: 'Открыть VK Музыку',
  close: 'Закрыть VK Музыку',
  logout: 'Выйти из VK',
  mix: 'VK Микс',
  mixAction: 'Запустить или приостановить VK Микс',
  mixUnavailable: 'Микс недоступен',
  mixSettings: 'Настройки микса',
  mixSettingsUnavailable: 'Настройки недоступны',
  save: 'Сохранить трек',
  saving: 'Сохраняем…',
  saved: 'Трек сохранён',
  saveUnavailable: 'Трек недоступен для сохранения',
  saveFailed: 'Не удалось сохранить трек',
  chooseLocal: 'Выбрать локальный трек',
  localPlayback: 'Локальный трек',
  localUnavailable: 'Файл недоступен. Выберите его снова.',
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
  useLayoutEffect(() => {
    for (const [key, value] of Object.entries(themeTokens(theme))) {
      document.documentElement.style.setProperty(key, value)
    }
    try {
      localStorage.setItem(themeStorageKey, JSON.stringify(theme))
    } catch {
      // Apply changes for this window when storage is unavailable.
    }
  }, [theme])
  const [section, setSection] = useState<Section>('offline')
  const [open, setOpen] = useState(false)
  const [hasSession, setHasSession] = useState(false)
  const [pending, setPending] = useState<ViewAction | AudioAction | null>(null)
  const [error, setError] = useState('')
  const [playbackError, setPlaybackError] = useState(false)
  const [sessionMode, setSessionMode] = useState<VkSessionMode>()
  const [mixPending, setMixPending] = useState(false)
  const [unavailableMixCommand, setUnavailableMixCommand] = useState<VkMusicCommand>()
  const [saving, setSaving] = useState(false)
  const [saveResult, setSaveResult] = useState<VkSaveResult>()
  const [track, setTrack] = useState<LocalTrack | null>(null)
  const [trackPending, setTrackPending] = useState(true)
  const [trackUnavailable, setTrackUnavailable] = useState(false)
  const audio = useRef<HTMLAudioElement>(null)
  const [localBlocked, setLocalBlocked] = useState(false)
  const request = useRef(0)
  const visible = open || pending === 'open'

  useEffect(() => window.vkMusic.onStopLocalPlayback(() => {
    setLocalBlocked(true)
    const element = audio.current
    if (!element) return true
    element.pause()
    element.removeAttribute('src')
    element.load()
    return element.paused
  }), [])

  useEffect(() => {
    void window.vkMusic.commandVkView('status')
      .then(setSessionMode)
      .catch(() => setSessionMode('temporary'))
    void window.vkMusic.commandLocalTrack('current')
      .then(setTrack)
      .catch(() => setTrackUnavailable(true))
      .finally(() => setTrackPending(false))
  }, [])

  async function changeView(command: ViewAction) {
    const currentRequest = ++request.current
    setMixPending(false)
    setUnavailableMixCommand(undefined)
    setSaveResult(undefined)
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

  function navigate(next: Section) {
    if ((section === 'online') !== (next === 'online')) {
      void window.vkMusic.commandVkView(next === 'online' ? 'show' : 'hide').catch(() => setError(copy.openError))
    }
    setSection(next)
  }

  async function switchAudio(command: AudioAction) {
    setPending(command)
    setPlaybackError(false)
    try {
      await window.vkMusic.commandVkView(command)
      setLocalBlocked(command === 'use-vk-audio')
    } catch {
      setPlaybackError(true)
    } finally {
      setPending(null)
    }
  }

  async function chooseLocalTrack() {
    setTrackPending(true)
    setTrackUnavailable(false)
    try {
      setTrack(await window.vkMusic.commandLocalTrack('select'))
    } catch {
      setTrackUnavailable(true)
    } finally {
      setTrackPending(false)
    }
  }

  async function changeMix(command: Exclude<VkMusicCommand, 'inspect'>) {
    const viewRequest = request.current
    setMixPending(true)
    try {
      const result = await window.vkMusic.commandVkMusic(command)
      if (request.current === viewRequest) setUnavailableMixCommand(result.dispatched ? undefined : command)
    } catch {
      if (request.current === viewRequest) setUnavailableMixCommand(command)
    } finally {
      if (request.current === viewRequest) setMixPending(false)
    }
  }

  async function saveTrack() {
    const viewRequest = request.current
    setSaving(true)
    setSaveResult(undefined)
    try {
      const result = await window.vkMusic.saveVkTrack()
      if (request.current === viewRequest) setSaveResult(result)
    } catch {
      if (request.current === viewRequest) setSaveResult('failed')
    } finally {
      setSaving(false)
    }
  }

  const saveStatus = saveResult === 'saved' ? copy.saved : saveResult === 'unavailable' ? copy.saveUnavailable
    : saveResult === 'failed' ? copy.saveFailed : ''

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
            <button type="button" disabled={pending !== null && pending !== 'open'}
              onClick={() => void changeView('close')}>
              {copy.close}
            </button>
            <button
              type="button"
              title={localBlocked ? copy.mixAction : undefined}
              disabled={pending !== null || mixPending}
              onClick={() => void (localBlocked ? changeMix('toggle-mix') : switchAudio('use-vk-audio'))}
            >
              {!localBlocked ? copy.useVkAudio : unavailableMixCommand === 'toggle-mix' ? copy.mixUnavailable : copy.mix}
            </button>
            <button
              type="button"
              disabled={pending !== null || mixPending}
              onClick={() => void changeMix('open-mix-settings')}
            >
              {unavailableMixCommand === 'open-mix-settings' ? copy.mixSettingsUnavailable : copy.mixSettings}
            </button>
            <button type="button" disabled={!open || !localBlocked || pending !== null || saving} onClick={() => void saveTrack()}>
              {saving ? copy.saving : copy.save}
            </button>
            <span className={styles.saveStatus} role="status">{playbackError ? copy.closeError : saveStatus}</span>
          </div>
        )}
      </header>
      <main className={styles.content} hidden={section === 'online' && visible}>
        {section === 'online' && (
          <section>
            <h2>{copy.sections.online}</h2>
            <button className={styles.primary} type="button" disabled={pending !== null || trackPending}
              onClick={() => void changeView('open')}>{copy.open}</button>
            <p role="status">{error || copy[sessionMode ?? 'checking']}</p>
          </section>
        )}
        <section hidden={section !== 'offline'}>
          <h2>{copy.library}</h2>
          {!track && !trackUnavailable && !trackPending && <p>{copy.noTrack}</p>}
          <button className={styles.primary} type="button" disabled={trackPending || pending !== null}
            onClick={() => void chooseLocalTrack()}>{copy.chooseLocal}</button>
          {(trackUnavailable || (track && !track.url)) && <p role="status">{copy.localUnavailable}</p>}
          {localBlocked && track?.url && !trackUnavailable && (
            <button type="button" disabled={pending !== null}
              onClick={() => void switchAudio('use-local-audio')}>{copy.useLocalAudio}</button>
          )}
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
            <AppearanceSettings theme={theme} onChange={setTheme} />
            <section className={styles.session}>
              <h2>{copy.settings}</h2>
              <p role="status">{error || copy[sessionMode ?? 'checking']}</p>
              <button type="button" disabled={pending !== null || (!hasSession && sessionMode !== 'persistent')}
                onClick={() => void changeView('logout')}>{copy.logout}</button>
            </section>
          </div>
        )}
      </main>
      {track && (
        <footer className={styles.player} hidden={section === 'online' && visible} aria-label={copy.localPlayback}>
          <div className={styles.playerContent}>
            <p>{track.name}</p>
            {track.url && !trackUnavailable && !localBlocked && (
              <audio ref={audio} controls preload="metadata" src={track.url}
                aria-label={copy.localPlayback} onError={() => setTrackUnavailable(true)} />
            )}
          </div>
        </footer>
      )}
    </>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing renderer root')

createRoot(root).render(<App />)
