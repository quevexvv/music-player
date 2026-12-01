import console from 'node:console'
import { mkdtempSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import assert from 'node:assert/strict'
import { clearTimeout, setTimeout } from 'node:timers'
import { app, BrowserWindow, session } from 'electron'
import { checkIntegration } from './integration/electron.mjs'
import { vkFixture, waitUntil } from './integration/playback.mjs'

delete process.env.ELECTRON_RENDERER_URL
const integration = process.argv.includes('--integration')
const profile = mkdtempSync(join(tmpdir(), 'vk-music-smoke-'))
app.setPath('userData', profile)
app.commandLine.appendSwitch('disable-background-networking')
if (process.platform === 'linux') app.commandLine.appendSwitch('password-store', 'basic')

let loaded = false
let available = integration
let musicRequests = 0
const isolatedSessions = new WeakSet()
const timeout = setTimeout(() => {
  console.error('Timed out waiting for the bundled application to load and quit.')
  app.exit(1)
}, 40_000)

app.on('will-quit', (event) => {
  if (!loaded) {
    event.preventDefault()
    app.exit(1)
  }
})

app.once('quit', (_event, exitCode) => {
  clearTimeout(timeout)
  if (loaded && exitCode === 0) {
    console.log(integration ? 'Electron VK integration checks passed.' : 'VK startup and retry smoke check passed.')
  }
})

const retryButton = 'Array.from(document.querySelectorAll("button")).find(button => button.textContent === "Повторить загрузку")'
const retryVisible = `(() => {
  const button = ${retryButton}
  return Boolean(button?.getClientRects().length && !button.disabled)
})()`
const activeVk = window => window.contentView.children.find(view =>
  view.getVisible?.() && view.webContents?.getURL().startsWith('https://vk.com/audio'))

async function checkWindow(window) {
  const read = script => window.webContents.executeJavaScript(script)
  await waitUntil(() => musicRequests > 0, 'The application did not request VK Music automatically.')
  if (!integration) {
    await waitUntil(() => read(retryVisible), 'The failed startup did not offer a visible retry.')
    assert.equal(activeVk(window), undefined)
    assert.equal(await read('document.querySelector("#root h1")?.textContent'), 'VK Music')
    assert.equal(await read('Boolean(document.querySelector("#unavailable")?.getClientRects().length)'), true)
    available = true
    await read(`${retryButton}.click(); void 0`)
  }
  const view = await waitUntil(() => activeVk(window), 'VK Music did not fill the main window.')
  const online = view.webContents
  await waitUntil(() => online.executeJavaScript('Boolean(document.querySelector("main h1"))').catch(() => false),
    'The synthetic VK Music page did not render.')
  assert.equal(BrowserWindow.getAllWindows().length, 1)
  const [width, height] = window.getContentSize()
  assert.deepEqual(view.getBounds(), { x: 0, y: 0, width, height })
  if (integration) {
    window.setContentSize(width - 80, height - 60)
    await waitUntil(() => {
      const [resizedWidth, resizedHeight] = window.getContentSize()
      const bounds = view.getBounds()
      return resizedWidth !== width && bounds.width === resizedWidth && bounds.height === resizedHeight
    }, 'The VK view did not fill the resized window.')
  }
  assert.equal(online.session.getStoragePath(), null)
  assert.deepEqual(await read('Object.keys(window.vkWindow).sort()'), ['onUnavailable', 'start'])
  assert.equal(await read('typeof window.vkMusic === "undefined" && !document.querySelector("nav, audio")'), true)
  if (integration) {
    await checkIntegration(window, online)
    available = false
    await online.loadURL('https://vk.com/audio?fixture=offline').catch(() => {})
    await waitUntil(() => read(retryVisible), 'A later network failure did not return to the retry screen.')
    available = true
    await read(`${retryButton}.click(); void 0`)
    await waitUntil(() => activeVk(window), 'The app did not recover from a later network failure.')
  }
}

app.once('browser-window-created', (_event, window) => {
  window.webContents.once('did-finish-load', () => {
    void checkWindow(window).then(() => {
      loaded = true
      window.close()
    }).catch((error) => {
      console.error(error)
      app.exit(1)
    })
  })
})

function isolateSession(browserSession) {
  if (isolatedSessions.has(browserSession)) return
  isolatedSessions.add(browserSession)
  browserSession.enableNetworkEmulation({ offline: true })
  browserSession.protocol.handle('https', ({ url }) => {
    if (url.startsWith('https://vk.com/audio')) {
      musicRequests++
      if (!available) return globalThis.Response.error()
    }
    return vkFixture(url)
  })
}

app.on('session-created', isolateSession)
void app.whenReady().then(() => isolateSession(session.defaultSession))

try {
  createRequire(import.meta.url)('../out/main/index.js')
} catch {
  console.error('Could not start the bundled application.')
  app.exit(1)
}
