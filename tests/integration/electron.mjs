import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { app, BrowserWindow, session } from 'electron'
import { checkPlayback, waitUntil } from './playback.mjs'
import { checkVkMusicLayout } from './vk-layout.mjs'
import { checkVkSource } from './vk-source.mjs'

export async function checkIntegration(window, online) {
  const appPreload = fileURLToPath(new URL('../../out/preload/app.js', import.meta.url))
  const vkPreload = fileURLToPath(new URL('../../out/preload/vk.js', import.meta.url))
  const probePreload = join(app.getPath('userData'), 'probe.cjs')
  writeFileSync(probePreload, `const { contextBridge, ipcRenderer } = require('electron')
    contextBridge.exposeInMainWorld('requestTestDownload', () => ipcRenderer.invoke('vk-music:download-current'))`)

  const createProbe = (preload, browserSession) => new BrowserWindow({
    show: false,
    webPreferences: { preload, session: browserSession, sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  const probeSession = session.fromPartition('ipc-test-vk')
  const otherRenderer = createProbe(appPreload)
  const unrelatedVk = createProbe(probePreload, probeSession)
  const isolatedVk = createProbe(vkPreload, probeSession)
  try {
    await Promise.all([
      otherRenderer.loadURL('about:blank'),
      unrelatedVk.loadURL('https://vk.com/audio'),
      isolatedVk.loadURL('https://vk.com/audio'),
    ])
    await assert.rejects(otherRenderer.webContents.executeJavaScript('window.vkWindow.start()'),
      /Invalid application command sender/)
    assert.equal(await unrelatedVk.webContents.executeJavaScript('window.requestTestDownload()'), 'unavailable')
    for (const contents of [online, isolatedVk.webContents]) {
      assert.equal(await contents.executeJavaScript(
        'typeof window.vkWindow === "undefined" && typeof window.vkMusic === "undefined" && typeof window.require === "undefined" && typeof window.process === "undefined"',
      ), true)
    }
    await checkVkSource(isolatedVk.webContents)
    const directSource = await isolatedVk.webContents.executeJavaScript(`
      (async () => {
        const audio = new Audio('https://synthetic.okcdn.ru/tone.wav')
        try {
          await audio.play()
          return window.__vkMusicReadSource()
        } finally {
          audio.pause()
        }
      })()
    `, true)
    assert.equal(directSource?.directUrl, 'https://synthetic.okcdn.ru/tone.wav')
    assert.ok(directSource.duration > 0)
    await isolatedVk.loadURL('https://vk.com/')
    await isolatedVk.webContents.executeJavaScript('history.pushState(null, "", "/audio"); void 0')
    await checkVkSource(isolatedVk.webContents)
    await checkVkMusicLayout(isolatedVk)
  } finally {
    otherRenderer.destroy()
    unrelatedVk.destroy()
    isolatedVk.destroy()
  }
  await checkPlayback(window, online)
  await online.loadURL('https://vk.com/audios123456?section=updates')
  assert.equal(online.getURL(), 'https://vk.com/audio')
  await online.executeJavaScript('history.pushState(null, "", "/audio?section=radio"); void 0')
  await waitUntil(() => online.getURL() === 'https://vk.com/audio' && !online.isLoading(),
    'An excluded VK section remained open after same-document navigation.')
}
