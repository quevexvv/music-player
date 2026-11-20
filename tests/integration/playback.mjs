import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { URL } from 'node:url'
import { setTimeout } from 'node:timers/promises'
import { dialog, session, webContents } from 'electron'

export function createTestTone() {
  const rate = 8_000
  const samples = rate * 2
  const wav = Buffer.alloc(44 + samples * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples * 2, 40)
  for (let index = 0; index < samples; index++) {
    wav.writeInt16LE(Math.round(3000 * Math.sin(2 * Math.PI * 440 * index / rate)), 44 + 2 * index)
  }
  return wav
}

async function waitUntil(predicate) {
  for (let index = 0; index < 100; index++) {
    if (await predicate()) return
    await setTimeout(25)
  }
  assert.fail('Playback state did not change within the expected time.')
}

export async function checkPlayback(window, sample) {
  const browserSession = session.fromPartition('vk', { cache: false })
  const tone = sample.toString('base64')
  const mp3 = readFileSync(new URL('../fixtures/direct-mp3.mp3', import.meta.url))
  const mp3Url = 'https://synthetic.vkuseraudio.net/direct.mp3'
  let finishImage
  const slowImage = new Promise(resolve => { finishImage = resolve })
  browserSession.protocol.handle('https', ({ url }) => {
    if (url.endsWith('/slow.png')) return slowImage
    if (url === mp3Url) return new globalThis.Response(mp3, {
      status: 206,
      headers: {
        'content-type': 'audio/mpeg',
        'content-length': String(mp3.length),
        'content-range': `bytes 0-${mp3.length - 1}/${mp3.length}`,
      },
    })
    return new globalThis.Response(
      `<audio loop src="data:audio/wav;base64,${tone}"></audio><img src="/slow.png">`,
      { headers: { 'content-type': 'text/html' } },
    )
  })
  const local = window.webContents
  const run = (script) => local.executeJavaScript(script, true)
  const audio = 'document.querySelector("audio")'
  const sourceReady = () => run(`Boolean(${audio}?.getAttribute("src"))`)
  await waitUntil(sourceReady)
  await run(`window.testAudio = ${audio}; window.testAudio.loop = true; window.testAudio.play()`)
  await waitUntil(() => local.isCurrentlyAudible())

  // With a negative acknowledgement, the next source must remain closed.
  const command = (name) => run(`window.vkMusic.commandVkView("${name}")`)
  await run('window.vkMusic.onStopLocalPlayback(() => false); void 0')
  await assert.rejects(command('open'), /VK view command failed/)
  assert.equal(webContents.getAllWebContents().some((contents) => contents !== local), false)
  assert.equal(await run('window.testAudio.paused'), false)

  // The real renderer registers its stop callback again after the reload.
  const reloaded = new Promise((resolve) => local.once('did-finish-load', resolve))
  window.reload()
  await reloaded
  await waitUntil(sourceReady)
  await run(`window.testAudio = ${audio}; window.testAudio.loop = true; window.testAudio.play()`)
  await waitUntil(() => local.isCurrentlyAudible())
  await run('document.querySelector("nav button").click()')
  await waitUntil(() => run('document.querySelector("main section:not([hidden]) button")?.disabled === false'))
  await run('document.querySelector("main section:not([hidden]) button").click()')
  try {
    await waitUntil(() => run(`
      ["VK Микс", "Настройки микса", "Сохранить трек"].every(label =>
        Array.from(document.querySelectorAll("header button")).some(button => button.textContent === label && !button.disabled))
    `))
    const loading = webContents.getAllWebContents().find(contents => contents !== local)
    assert.ok(loading?.isLoading())
  } finally {
    finishImage(new globalThis.Response(null, { status: 404 }))
  }
  assert.equal(await run('window.testAudio.paused && !window.testAudio.getAttribute("src")'), true)
  assert.equal(local.isAudioMuted(), true)

  const online = webContents.getAllWebContents().find((contents) => contents !== local)
  assert.ok(online)
  const onlineView = window.contentView.children.find(view => view.webContents === online)
  assert.ok(onlineView?.getVisible())
  await online.executeJavaScript(`window.testMarker = "original VK page"; ${audio}.play()`, true)
  await waitUntil(() => online.isCurrentlyAudible())

  await online.executeJavaScript(`(async () => {
    const track = ${audio}
    track.src = '${mp3Url}'
    await track.play().catch(error => { throw new Error(error.message) })
  })()`, true)
  const exportFolder = mkdtempSync(join(tmpdir(), 'vk-music-export-test-'))
  const exportedTrack = join(exportFolder, 'VK Music.mp3')
  const openDialog = dialog.showOpenDialog
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [exportFolder] })
  try {
    assert.equal(await run('window.vkMusic.saveVkTrack()'), 'saved')
    assert.deepEqual(readFileSync(exportedTrack), mp3)
  } finally {
    dialog.showOpenDialog = openDialog
  }

  const navigate = (index) => run(`document.querySelectorAll("nav button")[${index}].click()`)
  for (const section of [1, 2, 3]) {
    await navigate(section)
    await waitUntil(() => !onlineView.getVisible())
    assert.equal(online.isDestroyed(), false)
    assert.equal(online.isAudioMuted(), false)
    assert.equal(await online.executeJavaScript(`!${audio}.paused`), true)
    await navigate(0)
    await waitUntil(() => onlineView.getVisible())
    assert.equal(await online.executeJavaScript('window.testMarker'), 'original VK page')
  }

  await navigate(1)
  await waitUntil(() => !onlineView.getVisible())
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [exportedTrack] })
  try {
    await run('Array.from(document.querySelectorAll("main section:not([hidden]) button")).find(button => button.textContent === "Выбрать локальный трек").click()')
    await waitUntil(() => run('document.querySelector("footer")?.textContent.includes("VK Music.mp3")'))
  } finally {
    dialog.showOpenDialog = openDialog
  }
  await run('Array.from(document.querySelectorAll("main section:not([hidden]) button")).find(button => button.textContent === "Включить офлайн-воспроизведение").click()')
  await waitUntil(sourceReady)
  assert.equal(online.isDestroyed(), false)
  assert.equal(online.isAudioMuted(), true)
  assert.equal(local.isAudioMuted(), false)
  await run(`${audio}.play()`)
  await waitUntil(() => local.isCurrentlyAudible())

  await navigate(0)
  await waitUntil(() => onlineView.getVisible())
  assert.equal(online.isAudioMuted(), true)
  assert.equal(await online.executeJavaScript('window.testMarker'), 'original VK page')
  await run('Array.from(document.querySelectorAll("header button")).find(button => button.textContent === "Включить звук VK").click()')
  await waitUntil(() => !online.isAudioMuted())
  assert.equal(local.isAudioMuted(), true)

  await run('Array.from(document.querySelectorAll("header button")).find(button => button.textContent === "Закрыть VK Музыку").click()')
  await waitUntil(() => online.isDestroyed())
  assert.equal(local.isAudioMuted(), false)
}
