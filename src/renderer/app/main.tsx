import type { VkWindowBridge } from '../../shared/app-bridge'
import styles from './shell.module.css'

declare global {
  interface Window {
    vkWindow: VkWindowBridge
  }
}

const connection = document.getElementById('connection')
const connecting = document.getElementById('connecting')
const unavailable = document.getElementById('unavailable')
const retry = document.getElementById('retry')
if (!connection || !connecting || !unavailable || !(retry instanceof HTMLButtonElement)) {
  throw new Error('Connection screen is missing.')
}

connection.classList.add(styles.status)

const showUnavailable = () => {
  connection.hidden = false
  connecting.hidden = true
  unavailable.hidden = false
  retry.hidden = false
}

const start = async () => {
  retry.disabled = true
  retry.hidden = true
  unavailable.hidden = true
  connecting.hidden = false
  try {
    await window.vkWindow.start()
    if (unavailable.hidden) connection.hidden = true
  } catch {
    showUnavailable()
  } finally {
    retry.disabled = false
  }
}

const unsubscribe = window.vkWindow.onUnavailable(showUnavailable)
window.addEventListener('pagehide', unsubscribe, { once: true })
retry.addEventListener('click', () => void start())
void start()
