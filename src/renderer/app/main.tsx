import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { VkMusicCommand } from '../../shared/vk-music'
import type { AppBridge, VkSessionMode, VkViewCommand } from '../../shared/vk-view'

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
  const request = useRef(0)
  const visible = open || pending === 'open'

  useEffect(() => {
    void window.vkMusic.commandVkView('status')
      .then(setSessionMode)
      .catch(() => setSessionMode('temporary'))
  }, [])

  async function changeView(command: Exclude<VkViewCommand, 'status'>) {
    const currentRequest = ++request.current
    setMixPending(false)
    setUnavailableMixCommand(undefined)
    setPending(command)
    if (command === 'open') setHasSession(true)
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

  return (
    <main>
      <header className="toolbar">
        <h1>{copy.title}</h1>
        <button
          type="button"
          disabled={pending === 'logout' || pending === 'close'}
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
    </main>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing renderer root')

createRoot(root).render(<App />)
