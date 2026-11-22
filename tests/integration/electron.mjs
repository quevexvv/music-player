import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { BrowserWindow, session } from 'electron'
import { checkLibrary } from './library.mjs'
import { checkPlayback, createTestTone } from './playback.mjs'
import { checkVkLifecycle, checkVkMix } from './vk-mix.mjs'
import { checkVkSource } from './vk-source.mjs'

const id = randomUUID()
const mediaUrl = `vk-local-audio://library/track/${id}`
const sample = createTestTone()

export function prepareIntegration(profile) {
  const samplePath = join(profile, 'sample.m4a')
  writeFileSync(samplePath, sample)
  const path = realpathSync.native(samplePath)
  writeFileSync(join(profile, 'local-track.json'), JSON.stringify({ id, path, directory: dirname(path) }))
}

export async function checkIntegration(window) {
  const { webContents } = window
  const appPreload = fileURLToPath(new URL('../../out/preload/app.js', import.meta.url))
  const vkPreload = fileURLToPath(new URL('../../out/preload/vk.js', import.meta.url))
  const read = (script) => webContents.executeJavaScript(script)
  assert.deepEqual(await read('window.vkMusic.commandLocalTrack("current")'), { name: 'sample.m4a', url: mediaUrl })
  await assert.rejects(read('window.vkMusic.commandLocalTrack({ path: "sample.m4a" })'), /Invalid local audio command/)
  await assert.rejects(read('window.vkMusic.commandVkView("unknown")'), /Invalid VK view command/)
  await assert.rejects(read('window.vkMusic.commandVkMusic("unknown")'), /Invalid or unavailable VK music command/)

  const fetchMedia = (url, range) => webContents.session.fetch(url, { headers: { Range: range } })
  const partial = await fetchMedia(mediaUrl, 'bytes=0-8')
  assert.equal(partial.status, 206)
  assert.equal(partial.headers.get('content-range'), `bytes 0-8/${sample.length}`)
  assert.deepEqual(new Uint8Array(await partial.arrayBuffer()), new Uint8Array(sample.subarray(0, 9)))
  assert.equal((await fetchMedia(mediaUrl, `bytes=${sample.length}-`)).status, 416)
  assert.equal((await fetchMedia(mediaUrl.replace(id, randomUUID()), 'bytes=0-8')).status, 404)
  assert.equal((await fetchMedia(mediaUrl.replace('library', 'outside'), 'bytes=0-8')).status, 404)

  const createProbe = (preload, browserSession) => new BrowserWindow({
    show: false,
    webPreferences: { preload, session: browserSession, sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  const probeSession = session.fromPartition('ipc-test-vk')
  probeSession.protocol.handle('https', ({ url }) => url.endsWith('/tone.wav')
    ? new globalThis.Response(sample, { headers: { 'content-type': 'audio/wav' } })
    : new globalThis.Response('<p>Integration test</p>', { headers: { 'content-type': 'text/html' } }))
  const otherRenderer = createProbe(appPreload)
  const isolatedVk = createProbe(vkPreload, probeSession)
  try {
    await Promise.all([otherRenderer.loadURL('about:blank'), isolatedVk.loadURL('https://vk.com/audio')])
    await assert.rejects(
      otherRenderer.webContents.executeJavaScript('window.vkMusic.commandLocalTrack("current")'),
      /Invalid application command sender/,
    )
    await assert.rejects(
      otherRenderer.webContents.executeJavaScript('window.vkMusic.commandLibrary({ type: "state" })'),
      /Invalid application command sender/,
    )
    assert.equal(await isolatedVk.webContents.executeJavaScript(
      'typeof window.vkMusic === "undefined" && typeof window.require === "undefined" && typeof window.process === "undefined"',
    ), true)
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
    await checkVkMix(isolatedVk.webContents)
    await isolatedVk.loadURL('https://vk.com/')
    await isolatedVk.webContents.executeJavaScript('history.pushState(null, "", "/audio"); void 0')
    await checkVkSource(isolatedVk.webContents)
  } finally {
    otherRenderer.destroy()
    isolatedVk.destroy()
  }
  await checkVkLifecycle(window)
  await checkPlayback(window, sample)
  const openAppearance = `new Promise(resolve => {
    document.querySelectorAll('nav button')[3].click()
    requestAnimationFrame(() => requestAnimationFrame(resolve))
  })`
  const readAccent = 'getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()'
  await read(openAppearance)
  assert.equal(await read(`(async () => {
    const input = document.querySelectorAll('input[type="color"]')[1]
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '#e23c87')
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return ${readAccent}
  })()`), '#e23c87')
  const reloaded = once(webContents, 'did-finish-load')
  window.reload()
  await reloaded
  await read(openAppearance)
  assert.equal(await read(readAccent), '#e23c87')
  assert.equal(await read(`(async () => {
    document.querySelector('[aria-labelledby="appearance-heading"] button').click()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return ${readAccent}
  })()`), '#bed9c8')
  await checkLibrary(window)
}
