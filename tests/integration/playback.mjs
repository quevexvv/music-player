import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { URL } from 'node:url'
import { setTimeout } from 'node:timers/promises'
import { app, dialog } from 'electron'
import { parseFile } from 'music-metadata'

const mp3 = readFileSync(new URL('../fixtures/direct-mp3.mp3', import.meta.url))
const mp3Url = 'https://synthetic.vkuseraudio.net/direct.mp3'
const fragmented = readFileSync(new URL('../fixtures/fragmented-aac.mp4', import.meta.url))
const manifestUrl = 'https://synthetic.vkuseraudio.ru/recording.mpd'
const mediaUrl = 'https://synthetic.vkuseraudio.ru/recording.mp4'
const coverUrl = 'https://synthetic.vkuserphoto.ru/cover.webp'
const cover = Buffer.from('UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoQABAAAgA0JaACdLoB+AADsAD+8Oj3/yC5YXXI1/8gP+QH/ID/+PIAAAA=', 'base64')
const manifest = `<MPD type="static" mediaPresentationDuration="PT1.668S">
  <Representation><BaseURL>${mediaUrl}</BaseURL><SegmentBase/></Representation></MPD>`
const player = `<section>
  <div data-track-title></div><div data-track-artist></div>
  <input type="range">
  <div role="group" data-track-actions style="display:flex">
    <button type="button"><svg class="vkuiIcon--thumbs_down_outline_24" width="24" height="24"></svg></button>
  </div>
</section>`
const downloadHost = 'document.querySelector("[data-vk-player-download]")'
const downloadButton = `${downloadHost}?.shadowRoot?.querySelector("button")`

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

export async function waitUntil(predicate, message) {
  for (let index = 0; index < 200; index++) {
    const result = await predicate()
    if (result) return result
    await setTimeout(25)
  }
  assert.fail(message)
}

function audioResponse(bytes, contentType) {
  return new globalThis.Response(bytes, {
    status: 206,
    headers: {
      'content-type': contentType,
      'content-length': String(bytes.length),
      'content-range': `bytes 0-${bytes.length - 1}/${bytes.length}`,
    },
  })
}

export function vkFixture(url) {
  if (url === coverUrl) return new globalThis.Response(cover, { headers: { 'content-type': 'application/octet-stream' } })
  if (url === manifestUrl) return new globalThis.Response(manifest, {
    headers: { 'content-type': 'application/dash+xml', 'access-control-allow-origin': '*' },
  })
  if (url === mediaUrl) return audioResponse(fragmented, 'video/mp4')
  if (url === mp3Url) return audioResponse(mp3, 'audio/mpeg')
  if (url === 'https://synthetic.okcdn.ru/tone.wav') {
    return new globalThis.Response(createTestTone(), { headers: { 'content-type': 'audio/wav' } })
  }
  return new globalThis.Response(
    `<!doctype html><html lang="ru"><body><main><h1>Синтетическая страница VK Музыки</h1>
      <audio loop></audio><div id="test-player">${player}</div></main></body></html>`,
    { headers: { 'content-type': 'text/html; charset=utf-8' } },
  )
}

export async function checkPlayback(window, online) {
  const run = (script, userGesture = false) => online.executeJavaScript(script, userGesture)
  const documentState = () => run(`[document.querySelectorAll("[data-vk-player-download]").length,
    Boolean(${downloadHost}?.closest("[data-track-actions]")),
    ${downloadButton}?.getAttribute("aria-label") ?? null]`)
  const hasButton = async () => (await documentState())[0] === 1
  const buttonMissing = async () => (await documentState())[0] === 0
  assert.equal(await buttonMissing(), true)

  const mp3Metadata = { title: 'Прямой сигнал: MP3', artist: 'Тестовый исполнитель', album: 'Синтетический альбом',
    artwork: [{ src: coverUrl }] }
  const aacMetadata = { title: 'Фрагменты AAC', artist: 'Тестовый исполнитель', album: 'Синтетический альбом' }
  const showTrack = metadata => run(`
    navigator.mediaSession.metadata = new MediaMetadata(${JSON.stringify(metadata)})
    document.querySelector('[data-track-title]').textContent = navigator.mediaSession.metadata.title
    document.querySelector('[data-track-artist]').textContent = navigator.mediaSession.metadata.artist
  `)
  const clickDownload = async () => {
    const point = await run(`(() => {
      const box = ${downloadButton}.getBoundingClientRect()
      return { x: Math.floor(box.x + box.width / 2), y: Math.floor(box.y + box.height / 2) }
    })()`)
    window.focus()
    online.focus()
    const event = { ...point, button: 'left', clickCount: 1 }
    online.sendInputEvent({ ...event, type: 'mouseDown' })
    online.sendInputEvent({ ...event, type: 'mouseUp' })
  }

  await showTrack(mp3Metadata)
  await run(`(async () => {
    const track = document.querySelector('audio')
    track.src = ${JSON.stringify(mp3Url)}
    await track.play()
  })()`, true)
  assert.equal(online.isAudioMuted(), false)
  await waitUntil(hasButton, 'The current MP3 action was not added.')
  assert.deepEqual(await documentState(), [1, true, 'Скачать текущий трек'])

  await run(`(() => {
    const duplicate = document.querySelector('#test-player section').cloneNode(true)
    duplicate.querySelector('[data-vk-player-download]')?.remove()
    duplicate.id = 'duplicate-player'
    document.querySelector('main').append(duplicate)
  })()`)
  await waitUntil(buttonMissing, 'Download action was shown for ambiguous current-track controls.')
  await run(`document.querySelector('#duplicate-player').remove()`)
  await waitUntil(hasButton, 'The action did not reappear after the controls became unambiguous.')

  await run(`history.pushState(null, '', '/'); void 0`)
  await waitUntil(buttonMissing, 'The action remained visible outside the music route.')
  await run(`history.pushState(null, '', '/audios123?section=all'); void 0`)
  await waitUntil(hasButton, 'The action did not appear on the music SPA route.')
  await run(`(() => {
    const group = document.querySelector('[data-track-actions]')
    const replacement = group.cloneNode(true)
    replacement.querySelector('[data-vk-player-download]')?.remove()
    const rail = document.createElement('div')
    rail.style.cssText = 'display:flex; align-items:center; gap:4px'
    const dislike = replacement.querySelector('button')
    const lyrics = document.createElement('button')
    lyrics.setAttribute('aria-label', 'Текст песни')
    lyrics.innerHTML = '<svg class="vkuiIcon--text_tt_outline_24" width="24" height="24"></svg>'
    lyrics.querySelector('svg').style.transform = 'translateY(-3px)'
    for (const action of [dislike, lyrics]) {
      const item = document.createElement('div')
      item.style.cssText = 'display:flex; margin-inline:2px; width:36px; height:28px'
      action.style.cssText = 'display:grid; place-items:center; width:100%; height:100%; padding:0; border:0'
      item.append(action)
      rail.append(item)
    }
    replacement.append(rail)
    group.replaceWith(replacement)
  })()`)
  await waitUntil(hasButton, 'The action did not survive a player rerender.')
  assert.deepEqual(await documentState(), [1, true, 'Скачать текущий трек'])
  const placement = await run(`(() => {
    const reference = document.querySelector('[aria-label="Текст песни"]')
    const download = ${downloadHost}
    const centerY = element => {
      const rect = element.getBoundingClientRect()
      return rect.top + rect.height / 2
    }
    const nearest = download.previousElementSibling
    return {
      followsReference: nearest === reference || nearest === reference.parentElement,
      width: download.getBoundingClientRect().width,
      height: download.getBoundingClientRect().height,
      glyphOffset: Math.abs(centerY(reference.querySelector('svg')) - centerY(download.shadowRoot.querySelector('svg'))),
    }
  })()`)
  assert.ok(placement.followsReference && placement.width === 36 && placement.height === 28 && placement.glyphOffset <= 1,
    `The download action did not align with the adjacent VK control: ${JSON.stringify(placement)}`)
  await run(`(() => {
    const item = document.querySelector('[aria-label="Текст песни"]').parentElement
    item.style.width = '40px'
    item.style.flex = '0 0 40px'
  })()`)
  const nativeResize = () => run(`(() => {
    const item = document.querySelector('[aria-label="Текст песни"]').parentElement
    const download = ${downloadHost}
    return { nativeWidth: item.getBoundingClientRect().width, downloadWidth: download?.getBoundingClientRect().width,
      fittedWidth: download?.style.getPropertyValue('--download-width'), hidden: document.hidden }
  })()`)
  await waitUntil(async () => {
    const { nativeWidth, downloadWidth } = await nativeResize()
    return nativeWidth >= 39 && Math.abs(downloadWidth - nativeWidth) < 1
  }, 'The download action did not follow a resized native control.').catch(async (error) => {
    throw new Error(`${error.message} ${JSON.stringify(await nativeResize())}`, { cause: error })
  })

  await run(`(() => {
    const main = document.querySelector('main')
    main.id = 'page_body'
    main.style.minHeight = '175vh'
    const player = document.querySelector('#test-player section')
    player.dataset.testid = 'AudioPagePlayer'
    const compact = player.cloneNode(true)
    compact.querySelector('[data-vk-player-download]').remove()
    compact.removeAttribute('data-testid')
    compact.id = 'top_audio_player'
    const header = document.createElement('header')
    header.id = 'page_header_cont'
    header.style.cssText = 'position: sticky; top: 0; height: 92px; z-index: 1'
    header.append(compact)
    main.before(header)
  })()`)
  const inPlayer = (selector) => run(`Boolean(${downloadHost}?.closest(${JSON.stringify(selector)})) &&
    document.querySelectorAll('[data-vk-player-download]').length === 1`)
  await waitUntil(async () => await run('!document.getElementById("top_audio_player").getClientRects().length') && inPlayer('#page_body'),
    'The main player did not keep its download button while on screen.')
  await run('window.scrollTo(0, 420)')
  await waitUntil(() => inPlayer('#top_audio_player'), 'The compact player lost the download button after scrolling.')
    .catch(async (error) => {
      const state = await run(`(() => {
        const compact = document.getElementById('top_audio_player')
        return { scrollY, height: innerHeight, scrollHeight: document.scrollingElement.scrollHeight,
          mainTop: document.querySelector('#test-player section').getBoundingClientRect().top,
          mainVisible: document.documentElement.hasAttribute('data-vk-music-main-player-visible'),
          compactDisplay: getComputedStyle(compact).display, downloadPlayer: ${downloadHost}?.closest('section')?.id, hidden: document.hidden }
      })()`)
      throw new Error(`${error.message} ${JSON.stringify(state)}`, { cause: error })
    })
  await run('window.scrollTo(0, 0)')
  await waitUntil(() => inPlayer('#page_body'), 'The download button did not return to the main player.')
  await run(`(() => {
    document.getElementById('page_header_cont').remove()
    const main = document.getElementById('page_body')
    main.removeAttribute('id')
    main.style.removeProperty('min-height')
    document.querySelector('#test-player section').removeAttribute('data-testid')
  })()`)

  const exportFolder = mkdtempSync(join(app.getPath('userData'), 'export-'))
  const mp3File = join(exportFolder, 'Тестовый исполнитель — Прямой сигнал MP3.mp3')
  const exportedTrack = join(exportFolder, 'Тестовый исполнитель — Фрагменты AAC.m4a')
  const openDialog = dialog.showOpenDialog
  let requests = 0
  let cancel = true
  const chooseExportFolder = async () => {
    requests++
    return cancel ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [exportFolder] }
  }
  dialog.showOpenDialog = chooseExportFolder
  try {
    await run(`${downloadButton}.click(); void 0`, true)
    await setTimeout(80)
    assert.equal(requests, 0, 'A page script invoked the download dialog.')

    await clickDownload()
    await waitUntil(() => requests === 1, 'A trusted click did not open the export dialog.')
    await waitUntil(() => run(`${downloadButton}?.getAttribute('aria-disabled') === 'false'`), 'The action stayed busy after cancellation.')
    assert.deepEqual(readdirSync(exportFolder), [])

    cancel = false
    await clickDownload()
    await waitUntil(() => run(`${downloadHost}?.getAttribute('data-vk-player-download') === 'saved'`), 'The MP3 download did not finish.')
    const { common } = await parseFile(mp3File)
    assert.deepEqual([common.title, common.artist, common.album], [mp3Metadata.title, mp3Metadata.artist, undefined])
    assert.equal(common.picture[0].format, 'image/png')
    assert.equal(requests, 2)

    await showTrack(aacMetadata)
    await run(`(async () => {
      const manifest = await fetch(${JSON.stringify(manifestUrl)}, { credentials: 'omit' })
      if (!manifest.ok) throw new Error('Synthetic manifest was unavailable.')
      await manifest.text()
      const cover = document.createElement('div')
      cover.className = 'audio_page_player__cover'
      cover.style.cssText = 'width: 16px; height: 16px; background-image: url(${coverUrl})'
      const player = document.querySelector('#test-player section')
      player.className = 'ModernAudioPlayer'
      player.append(cover)
      const track = document.querySelector('audio')
      const source = new MediaSource()
      const opened = new Promise(resolve => source.addEventListener('sourceopen', resolve, { once: true }))
      track.src = URL.createObjectURL(source)
      await opened
      const buffer = source.addSourceBuffer('audio/mp4; codecs="mp4a.40.2"')
      const loaded = new Promise((resolve, reject) => {
        buffer.addEventListener('updateend', resolve, { once: true })
        buffer.addEventListener('error', reject, { once: true })
      })
      buffer.appendBuffer(Uint8Array.from(atob(${JSON.stringify(fragmented.toString('base64'))}), char => char.charCodeAt(0)))
      await loaded
      source.endOfStream()
      await track.play()
    })()`, true)
    await waitUntil(hasButton, 'The current AAC action was not added.')
    window.focus()
    online.focus()
    assert.equal(await run(`(() => {
      const button = ${downloadButton}
      button.focus()
      return button.getRootNode().activeElement === button
    })()`), true)
    online.sendInputEvent({ type: 'keyDown', keyCode: 'Space' })
    online.sendInputEvent({ type: 'keyUp', keyCode: 'Space' })
    await waitUntil(() => requests === 3, 'The keyboard action did not open the export dialog.')
    await waitUntil(() => run(`${downloadHost}?.getAttribute('data-vk-player-download') === 'saved'`), 'The M4A download did not finish.')
    const { common: aacTags } = await parseFile(exportedTrack)
    assert.deepEqual([aacTags.title, aacTags.artist, aacTags.album], [aacMetadata.title, aacMetadata.artist, undefined])
    assert.equal(aacTags.picture[0].format, 'image/png')
    assert.deepEqual(readdirSync(exportFolder).toSorted(), [
      'Тестовый исполнитель — Прямой сигнал MP3.mp3', 'Тестовый исполнитель — Фрагменты AAC.m4a',
    ].toSorted())
  } finally {
    dialog.showOpenDialog = openDialog
  }
}
