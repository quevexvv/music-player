import console from 'node:console'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { clearTimeout, setTimeout } from 'node:timers'
import { app, session, webContents } from 'electron'

delete process.env.ELECTRON_RENDERER_URL
app.setPath('userData', mkdtempSync(join(tmpdir(), 'vk-music-smoke-')))
app.commandLine.appendSwitch('disable-background-networking')

let loaded = false
const timeout = setTimeout(() => {
  console.error('Timed out waiting for the bundled application to load and quit.')
  app.exit(1)
}, 20_000)

app.on('will-quit', (event) => {
  if (!loaded) {
    event.preventDefault()
    app.exit(1)
  }
})

app.once('quit', (_event, exitCode) => {
  clearTimeout(timeout)
  if (loaded && exitCode === 0) {
    console.log('Offline startup smoke check passed.')
  }
})

app.once('browser-window-created', (_event, window) => {
  window.webContents.once('did-finish-load', () => {
    if (webContents.getAllWebContents().some((contents) => contents !== window.webContents)) {
      console.error('Unexpected web contents during offline startup.')
      app.exit(1)
      return
    }
    void window.webContents.executeJavaScript(`
      new Promise((resolve) => {
        const observer = new MutationObserver(check)
        function check() {
          if (document.querySelector('#root h1')?.textContent === 'VK Music') {
            observer.disconnect()
            resolve(true)
          }
        }
        observer.observe(document.body, { childList: true, subtree: true })
        check()
      })
    `).then(() => {
      loaded = true
      window.close()
    }).catch(() => app.exit(1))
  })
})

function disableNetwork(browserSession) {
  browserSession.enableNetworkEmulation({ offline: true })
}

app.on('session-created', disableNetwork)

void app.whenReady().then(async () => {
  disableNetwork(session.defaultSession)
  await import('../out/main/index.js')
}).catch(() => {
  console.error('Could not start the bundled application.')
  app.exit(1)
})
