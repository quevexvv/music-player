import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { LocalTrack } from '../../shared/local-track'
import type { VkMusicCommand } from '../../shared/vk-music'
import type { AppBridge, VkSaveResult, VkSessionMode, VkViewCommand } from '../../shared/vk-view'

declare global {
  interface Window {
    vkMusic: AppBridge
  }
}

const copy = {
  title: 'VK Music',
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
  chooseLocal: 'Выбрать локальный M4A',
  localPlayback: 'Локальный трек',
  localUnavailable: 'Файл недоступен. Выберите его снова.',
  checking: 'Проверяем возможность сохранения входа.',
  persistent: 'Вход в VK сохраняется между запусками.',
  temporary: 'Текущий вход в VK действует до завершения приложения.',
  openError: 'Не удалось открыть VK Музыку. Проверьте подключение и попробуйте ещё раз.',
  logoutError: 'Не удалось очистить сеанс VK. Повторите выход или перезапустите приложение.',
  savedSessionUnavailable: 'Временный сеанс закрыт. Для выхода из сохранённого сеанса откройте системное хранилище и перезапустите приложение.',
}

function App() {
  const [open, setOpen] = useState(false)
  const [hasSession, setHasSession] = useState(false)
  const [pending, setPending] = useState<VkViewCommand | null>(null)
  const [error, setError] = useState('')
  const [sessionMode, setSessionMode] = useState<VkSessionMode>()
  const [mixPending, setMixPending] = useState(false)
  const [unavailableMixCommand, setUnavailableMixCommand] = useState<VkMusicCommand>()
  const [saving, setSaving] = useState(false)
  const [saveResult, setSaveResult] = useState<VkSaveResult>()
  const [track, setTrack] = useState<LocalTrack | null>(null)
  const [trackPending, setTrackPending] = useState(true)
  const [trackUnavailable, setTrackUnavailable] = useState(false)
  const audio = useRef<HTMLAudioElement>(null)
  const request = useRef(0)
  const visible = open || pending === 'open'

  useEffect(() => {
    void window.vkMusic.commandVkView('status')
      .then(setSessionMode)
      .catch(() => setSessionMode('temporary'))
    void window.vkMusic.commandLocalTrack('current')
      .then(setTrack)
      .catch(() => setTrackUnavailable(true))
      .finally(() => setTrackPending(false))
  }, [])

  async function changeView(command: Exclude<VkViewCommand, 'status'>) {
    const currentRequest = ++request.current
    setMixPending(false)
    setUnavailableMixCommand(undefined)
    setSaveResult(undefined)
    setPending(command)
    if (command === 'open') {
      audio.current?.pause()
      setHasSession(true)
    }
    setError('')
    try {
      const notice = await window.vkMusic.commandVkView(command)
      if (currentRequest !== request.current) return
      setOpen(command === 'open')
      if (command === 'logout') setHasSession(false)
      if (notice === 'saved-session-unavailable') setError(copy.savedSessionUnavailable)
    } catch {
      if (currentRequest !== request.current) return
      setOpen(false)
      setError(command === 'logout' ? copy.logoutError : copy.openError)
    } finally {
      if (currentRequest === request.current) setPending(null)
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
    <main>
      <header className="toolbar">
        <h1>{copy.title}</h1>
        <button
          type="button"
          disabled={pending === 'logout' || pending === 'close' || trackPending}
          onClick={() => void changeView(visible ? 'close' : 'open')}
        >
          {visible ? copy.close : copy.open}
        </button>
        {visible && (
          <>
            <button
              type="button"
              title={copy.mixAction}
              disabled={pending === 'close' || pending === 'logout' || mixPending}
              onClick={() => void changeMix('toggle-mix')}
            >
              {unavailableMixCommand === 'toggle-mix' ? copy.mixUnavailable : copy.mix}
            </button>
            <button
              type="button"
              disabled={pending === 'close' || pending === 'logout' || mixPending}
              onClick={() => void changeMix('open-mix-settings')}
            >
              {unavailableMixCommand === 'open-mix-settings' ? copy.mixSettingsUnavailable : copy.mixSettings}
            </button>
            <button type="button" disabled={!open || pending !== null || saving} onClick={() => void saveTrack()}>
              {saving ? copy.saving : copy.save}
            </button>
            <span className="save-status" role="status">{saveStatus}</span>
          </>
        )}
        <button
          type="button"
          disabled={pending !== null || (!hasSession && sessionMode !== 'persistent')}
          onClick={() => void changeView('logout')}
        >
          {copy.logout}
        </button>
      </header>
      <p className="status" role="status">{error || copy[sessionMode ?? 'checking']}</p>
      {!visible && pending === null && (
        <section className="status" aria-label={copy.localPlayback}>
          <button type="button" disabled={trackPending} onClick={() => void chooseLocalTrack()}>
            {copy.chooseLocal}
          </button>
          {track && <p className="local-track-name">{track.name}</p>}
          {track?.url && !trackUnavailable && (
            <audio ref={audio} controls preload="metadata" src={track.url}
              onError={() => setTrackUnavailable(true)} />
          )}
          {(trackUnavailable || (track && !track.url)) && <p role="status">{copy.localUnavailable}</p>}
        </section>
      )}
    </main>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing renderer root')

createRoot(root).render(<App />)
