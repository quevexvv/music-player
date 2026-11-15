import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { AppBridge, VkViewCommand } from '../../shared/vk-view'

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
  session: 'Вход действует до завершения приложения.',
  openError: 'Не удалось открыть VK Музыку. Проверьте подключение и попробуйте ещё раз.',
  logoutError: 'Не удалось очистить сеанс VK. Повторите выход или перезапустите приложение.',
}

function App() {
  const [open, setOpen] = useState(false)
  const [hasSession, setHasSession] = useState(false)
  const [pending, setPending] = useState<VkViewCommand | null>(null)
  const [error, setError] = useState('')
  const request = useRef(0)
  const visible = open || pending === 'open'

  async function changeView(command: VkViewCommand) {
    const currentRequest = ++request.current
    setPending(command)
    if (command === 'open') setHasSession(true)
    setError('')
    try {
      await window.vkMusic.commandVkView(command)
      if (currentRequest !== request.current) return
      setOpen(command === 'open')
      if (command === 'logout') setHasSession(false)
    } catch {
      if (currentRequest !== request.current) return
      setOpen(false)
      setError(command === 'logout' ? copy.logoutError : copy.openError)
    } finally {
      if (currentRequest === request.current) setPending(null)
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
        <button type="button" disabled={pending !== null || !hasSession} onClick={() => void changeView('logout')}>
          {copy.logout}
        </button>
      </header>
      <p className="status" role="status">{error || copy.session}</p>
    </main>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing renderer root')

createRoot(root).render(<App />)
