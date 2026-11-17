import console from 'node:console'
import { mkdtempSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import assert from 'node:assert/strict'
import { clearTimeout, setTimeout } from 'node:timers'
import { app, session, webContents } from 'electron'
import { checkIntegration, prepareIntegration } from './integration/electron.mjs'

delete process.env.ELECTRON_RENDERER_URL
const integration = process.argv.includes('--integration')
const profile = mkdtempSync(join(tmpdir(), 'vk-music-smoke-'))
app.setPath('userData', profile)
if (integration) prepareIntegration(profile)
app.commandLine.appendSwitch('disable-background-networking')
if (process.platform === 'linux') app.commandLine.appendSwitch('password-store', 'basic')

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
    console.log(integration ? 'Electron IPC and media protocol checks passed.' : 'Offline startup smoke check passed.')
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
    `).then(async () => {
      const mode = await window.webContents.executeJavaScript('window.vkMusic.commandVkView("status")')
      if (mode !== 'temporary') throw new Error('Unexpected saved session without a verified key store.')
      const navigation = await window.webContents.executeJavaScript(`
        (async () => {
          const buttons = [...document.querySelectorAll('nav button')]
          const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const selected = () => document.querySelector('nav [aria-current="page"]')?.textContent
          const result = [selected()]
          for (const button of buttons) {
            button.focus()
            button.click()
            await frames()
            result.push([selected(), document.querySelector('main section:not([hidden]) h2')?.textContent, document.activeElement === button])
          }
          return result
        })()
      `)
      assert.deepEqual(navigation, [
        'Офлайн',
        ['Онлайн', 'Онлайн', true],
        ['Офлайн', 'Локальная библиотека', true],
        ['Загрузки', 'Загрузки', true],
        ['Настройки', 'Оформление', true],
      ])
      if (integration) await checkIntegration(window)
      loaded = true
      window.close()
    }).catch((error) => {
      console.error(error)
      app.exit(1)
    })
  })
})

function disableNetwork(browserSession) {
  browserSession.enableNetworkEmulation({ offline: true })
}

app.on('session-created', disableNetwork)

void app.whenReady().then(() => disableNetwork(session.defaultSession))

try {
  createRequire(import.meta.url)('../out/main/index.js')
} catch {
  console.error('Could not start the bundled application.')
  app.exit(1)
}
