import { useState } from 'react'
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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function changeView(command: VkViewCommand) {
    setBusy(true)
    setError('')
    try {
      await window.vkMusic.commandVkView(command)
      setOpen(command === 'open')
      if (command !== 'close') setHasSession(command === 'open')
    } catch {
      setOpen(false)
      setHasSession(true)
      setError(command === 'logout' ? copy.logoutError : copy.openError)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main>
      <header className="toolbar">
        <h1>{copy.title}</h1>
        <button type="button" disabled={busy} onClick={() => void changeView(open ? 'close' : 'open')}>
          {open ? copy.close : copy.open}
        </button>
        <button type="button" disabled={busy || !hasSession} onClick={() => void changeView('logout')}>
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
