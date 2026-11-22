import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { URL } from 'node:url'
import { setTimeout } from 'node:timers/promises'
import { dialog, session, webContents } from 'electron'
import { parseFile } from 'music-metadata'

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

async function checkAddTrack(online, run, { title, artist }) {
  await online.executeJavaScript(`
    const nowPlaying = document.createElement('div')
    nowPlaying.innerHTML = '<h3 id="now-playing-title" title="Другой трек">Другой…</h3><p id="now-playing-artist"></p>' +
      '<div class="ModernAudioPlayer"><div><div><button id="add-current"><svg data-icon="add_24"></svg></button></div></div>' +
      '<div><div><button id="dislike-current"><svg data-icon="dislike_outline_24"></svg></button></div></div></div>' +
      '<ul><li><span></span><a></a>' +
      '<button aria-label="Добавить в мою музыку"></button></li></ul>'
    nowPlaying.querySelector('#now-playing-artist').textContent = ${JSON.stringify(artist)}
    nowPlaying.querySelector('li span').textContent = ${JSON.stringify(title)}
    nowPlaying.querySelector('li a').textContent = ${JSON.stringify(artist)}
    nowPlaying.dataset.clicks = '0'
    nowPlaying.addEventListener('click', ({ target }) => {
      if (target.tagName !== 'BUTTON') return
      nowPlaying.dataset.clicks = String(Number(nowPlaying.dataset.clicks) + 1)
      if (target.id === 'add-current') {
        setTimeout(() => target.querySelector('svg').setAttribute('data-icon', 'done_24'), 25)
      }
    })
    document.body.append(nowPlaying)
  `)
  assert.equal(await run('window.vkMusic.addVkTrack()'), 'unavailable')
  assert.equal(await online.executeJavaScript('nowPlaying.dataset.clicks'), '0')
  await online.executeJavaScript(`document.getElementById('now-playing-title').title = ${JSON.stringify(title)}`)
  assert.equal(await run('window.vkMusic.addVkTrack()'), 'unavailable')
  assert.equal(await online.executeJavaScript('nowPlaying.dataset.clicks'), '0')
  await online.executeJavaScript(`document.getElementById('now-playing-title').textContent = ${JSON.stringify(title.slice(0, 4) + '…')}`)
  const click = () => run(`Array.from(document.querySelectorAll('header button'))
    .find(button => button.textContent?.trim() === 'В моей музыке').click()`)
  const pressed = (value) => run(`Array.from(document.querySelectorAll('header button'))
    .find(button => button.textContent?.trim() === 'В моей музыке')?.getAttribute('aria-pressed') === '${value}'`)
  const status = (copy) => run(`Array.from(document.querySelectorAll('header [role="status"]'))
    .some(status => status.textContent?.trim() === ${JSON.stringify(copy)})`)
  await online.executeJavaScript(`
    const competingAdd = document.createElement('button')
    competingAdd.setAttribute('aria-label', 'Добавить в мою музыку')
    nowPlaying.querySelector('.ModernAudioPlayer').append(competingAdd)
  `)
  assert.equal(await run('window.vkMusic.addVkTrack()'), 'unavailable')
  assert.equal(await online.executeJavaScript('nowPlaying.dataset.clicks'), '0')
  await online.executeJavaScript('competingAdd.remove()')
  await click()
  await waitUntil(() => status('Трек добавлен в мою музыку ВКонтакте'))
  await waitUntil(() => pressed(true))
  assert.equal(await run('window.vkMusic.addVkTrack()'), 'already-added')
  assert.equal(await online.executeJavaScript('nowPlaying.dataset.clicks'), '1')
  await online.executeJavaScript(`
    const singleArtistMetadata = navigator.mediaSession.metadata
    navigator.mediaSession.metadata = null
    nowPlaying.remove()
  `)
  await waitUntil(() => pressed(false))

  await online.executeJavaScript(`
    const compactArtists = [singleArtistMetadata.artist, 'Гость', 'Группа']
    navigator.mediaSession.metadata = new MediaMetadata({
      title: singleArtistMetadata.title, artist: compactArtists.join(', '),
    })
    const compact = document.createElement('section')
    compact.innerHTML = '<div><div id="compact-title"></div><div id="compact-artist" style="display:flex"></div>' +
      '<input type="range"><div><div><div><div><div role="group">' +
      '<button id="compact-add"><svg class="vkuiIcon--done_outline_24"></svg></button>' +
      '<button><svg class="vkuiIcon--thumbs_down_outline_24"></svg></button></div></div></div></div></div></div>'
    compact.querySelector('#compact-title').textContent = ${JSON.stringify(title)}
    compact.querySelector('#compact-artist').textContent = compactArtists.toReversed().join(' , ')
    compact.dataset.clicks = '0'
    compact.querySelector('#compact-add').addEventListener('click', ({ currentTarget }) => {
      const icon = currentTarget.querySelector('svg')
      const added = icon.classList.contains('vkuiIcon--done_outline_24')
      setTimeout(() => icon.setAttribute('class', added ? 'vkuiIcon--add_24' : 'vkuiIcon--done_outline_24'), 1500)
      compact.dataset.clicks = String(Number(compact.dataset.clicks) + 1)
    })
    document.body.append(compact)
  `)
  assert.equal(await run('window.vkMusic.addVkTrack()'), 'unavailable')
  await online.executeJavaScript(`
    const compactArtist = document.getElementById('compact-artist')
    compactArtist.replaceChildren(...compactArtists.flatMap((name, index) => {
      const link = document.createElement('a')
      link.textContent = name
      return index > 0 ? [', ', link] : [link]
    }))
  `)
  assert.equal(await online.executeJavaScript(`compactArtist.innerText.replace(/\\s+/g, ' ')`),
    [artist, 'Гость', 'Группа'].join(' , '))
  await click()
  await waitUntil(() => status('Трек убран из моей музыки ВКонтакте'))
  assert.equal(await online.executeJavaScript('compact.dataset.clicks'), '1')
  await click()
  await waitUntil(() => status('Трек добавлен в мою музыку ВКонтакте'))
  await waitUntil(() => pressed(true))
  const membership = await run('window.vkMusic.getVkTrackMembership()')
  assert.equal(membership.added, true)
  await online.executeJavaScript(`
    const testMetadata = navigator.mediaSession.metadata
    const compactTitle = document.getElementById('compact-title')
    navigator.mediaSession.metadata = new MediaMetadata({ title: 'Следующий трек', artist: testMetadata.artist })
    compactTitle.textContent = 'Следующий трек'
  `)
  assert.equal(await run(`window.vkMusic.removeVkTrack(${JSON.stringify(membership.trackKey)})`), 'unavailable')
  assert.equal(await online.executeJavaScript('compact.dataset.clicks'), '2')
  await online.executeJavaScript('navigator.mediaSession.metadata = singleArtistMetadata; compact.remove()')
}

export async function checkPlayback(window, sample) {
  const browserSession = session.fromPartition('vk', { cache: false })
  const tone = sample.toString('base64')
  const mp3 = readFileSync(new URL('../fixtures/direct-mp3.mp3', import.meta.url))
  const mp3Url = 'https://synthetic.vkuseraudio.net/direct.mp3'
  const fragmented = readFileSync(new URL('../fixtures/fragmented-aac.mp4', import.meta.url))
  const manifestUrl = 'https://synthetic.vkuseraudio.ru/recording.mpd'
  const mediaUrl = 'https://synthetic.vkuseraudio.ru/recording.mp4'
  const coverUrl = 'https://synthetic.vkuserphoto.ru/cover.webp'
  const cover = Buffer.from('UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoQABAAAgA0JaACdLoB+AADsAD+8Oj3/yC5YXXI1/8gP+QH/ID/+PIAAAA=', 'base64')
  const manifest = `<MPD type="static" mediaPresentationDuration="PT1.668S">
    <Representation><BaseURL>${mediaUrl}</BaseURL><SegmentBase/></Representation></MPD>`
  let finishImage
  let vkAvailable = true
  const slowImage = new Promise(resolve => { finishImage = resolve })
  browserSession.protocol.handle('https', ({ url }) => {
    if (url.endsWith('/slow.png')) return slowImage
    if (url === coverUrl) return new globalThis.Response(cover, { headers: { 'content-type': 'application/octet-stream' } })
    if (url === manifestUrl) return new globalThis.Response(manifest, {
      headers: { 'content-type': 'application/dash+xml', 'access-control-allow-origin': '*' },
    })
    if (url === mediaUrl) return new globalThis.Response(fragmented, {
      status: 206,
      headers: {
        'content-type': 'video/mp4', 'content-length': String(fragmented.length),
        'content-range': `bytes 0-${fragmented.length - 1}/${fragmented.length}`,
      },
    })
    if (url === mp3Url) return new globalThis.Response(mp3, {
      status: 206,
      headers: {
        'content-type': 'audio/mpeg',
        'content-length': String(mp3.length),
        'content-range': `bytes 0-${mp3.length - 1}/${mp3.length}`,
      },
    })
    if (!vkAvailable) return globalThis.Response.error()
    return new globalThis.Response(
      `<audio loop src="data:audio/wav;base64,${tone}"></audio><img src="/slow.png">
      <button aria-label="Слушать VK Микс"></button><button aria-label="Настройки микса"></button>`,
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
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
      Array.from(document.querySelectorAll("header button")).some(button => button.textContent === "Сохранить трек" && !button.disabled)
    `))
    const loading = webContents.getAllWebContents().find(contents => contents !== local)
    assert.ok(loading?.isLoading())
  } finally {
    finishImage(new globalThis.Response(null, { status: 404 }))
  }
  await waitUntil(() => run(`
    ["Запустить Микс", "Настройки микса"].every(label =>
      Array.from(document.querySelectorAll("header button")).some(button => button.textContent === label && !button.disabled))
  `)).catch(async error => {
    const controls = await run('Array.from(document.querySelectorAll("header button"), button => [button.textContent, button.disabled])')
    const mix = await run('window.vkMusic.commandVkMusic("inspect")')
    throw new Error(`Mix controls were not ready: ${JSON.stringify({ controls, mix })}`, { cause: error })
  })
  assert.equal(await run('window.testAudio.paused && !window.testAudio.getAttribute("src")'), true)
  assert.equal(local.isAudioMuted(), true)

  const online = webContents.getAllWebContents().find((contents) => contents !== local)
  assert.ok(online)
  const onlineView = window.contentView.children.find(view => view.webContents === online)
  assert.ok(onlineView?.getVisible())
  await online.executeJavaScript(`window.testMarker = "original VK page"; ${audio}.play()`, true)
  await waitUntil(() => online.isCurrentlyAudible())

  const shellReloaded = new Promise(resolve => local.once('did-finish-load', resolve))
  window.reload()
  await shellReloaded
  await waitUntil(() => run('document.querySelector("nav [aria-current]")?.textContent === "Офлайн"'))
  assert.equal(onlineView.getVisible(), false, 'The reloaded shell must hide VK on the offline tab.')
  assert.equal(online.isCurrentlyAudible(), true)
  await run('document.querySelector("nav button").click()')
  await waitUntil(() => onlineView.getVisible() && run(`document.querySelector('main').hidden &&
    Array.from(document.querySelectorAll('header button')).some(button => button.textContent === 'Закрыть VK Музыку')`))
  assert.equal(await online.executeJavaScript('window.testMarker'), 'original VK page')

  const mp3Metadata = { title: 'Прямой сигнал: MP3', artist: 'Тестовый исполнитель', album: 'Синтетический альбом',
    artwork: [{ src: coverUrl }] }
  const aacMetadata = { title: 'Фрагменты AAC', artist: 'Тестовый исполнитель', album: 'Синтетический альбом' }
  const useDirectTrack = () => online.executeJavaScript(`(async () => {
    navigator.mediaSession.metadata = new MediaMetadata(${JSON.stringify(mp3Metadata)})
    const track = ${audio}
    track.src = ${JSON.stringify(mp3Url)}
    await track.play().catch(error => { throw new Error(error.message) })
  })()`, true)
  await useDirectTrack()
  await checkAddTrack(online, run, mp3Metadata)
  const exportFolder = mkdtempSync(join(tmpdir(), 'vk-music-export-test-'))
  const mp3File = join(exportFolder, 'Тестовый исполнитель — Прямой сигнал MP3.mp3')
  const aacName = 'Тестовый исполнитель — Фрагменты AAC.m4a'
  const exportedTrack = join(exportFolder, aacName)
  const openDialog = dialog.showOpenDialog
  dialog.showOpenDialog = async () => {
    // Later changes in the page must not change which tags belong to the captured source.
    await online.executeJavaScript('navigator.mediaSession.metadata = new MediaMetadata({ title: "Следующий трек" }); void 0')
    return { canceled: false, filePaths: [exportFolder] }
  }
  try {
    assert.equal(await run('window.vkMusic.saveVkTrack()'), 'saved')
    const { common } = await parseFile(mp3File)
    assert.deepEqual([common.title, common.artist, common.album], [mp3Metadata.title, mp3Metadata.artist, undefined])
    assert.equal(common.picture[0].format, 'image/png')

    await online.executeJavaScript(`(async () => {
      const manifest = await fetch(${JSON.stringify(manifestUrl)}, { credentials: 'omit' })
      if (!manifest.ok) throw new Error('Synthetic manifest was unavailable.')
      await manifest.text()
      navigator.mediaSession.metadata = new MediaMetadata(${JSON.stringify(aacMetadata)})
      const player = document.createElement('div')
      player.className = 'ModernAudioPlayer'
      player.textContent = ${JSON.stringify(aacMetadata.title + ' ' + aacMetadata.artist)}
      const cover = document.createElement('div')
      cover.className = 'audio_page_player__cover'
      cover.style.cssText = 'width: 16px; height: 16px; background-image: url(${coverUrl})'
      player.append(cover)
      document.body.append(player)
      const track = ${audio}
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
    assert.equal(await run('window.vkMusic.saveVkTrack()'), 'saved')
    const { common: aacTags } = await parseFile(exportedTrack)
    assert.deepEqual([aacTags.title, aacTags.artist, aacTags.album], [aacMetadata.title, aacMetadata.artist, undefined])
    assert.equal(aacTags.picture[0].format, 'image/png')
    await useDirectTrack()
    await online.executeJavaScript('navigator.mediaSession.metadata = null; void 0')
    assert.equal(await run('window.vkMusic.saveVkTrack()'), 'saved-with-incomplete-metadata')
    assert.deepEqual(readFileSync(join(exportFolder, 'VK Music.mp3')), mp3)
    await useDirectTrack()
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
    await waitUntil(() => run(`document.querySelector('footer')?.textContent.includes(${JSON.stringify(aacName)})`))
  } finally {
    dialog.showOpenDialog = openDialog
  }
  await run('Array.from(document.querySelectorAll("main section:not([hidden]) button")).find(button => button.textContent === "Включить офлайн-воспроизведение").click()')
  await waitUntil(sourceReady)
  assert.equal(online.isDestroyed(), false)
  assert.equal(online.isAudioMuted(), true)
  assert.equal(local.isAudioMuted(), false)
  await run(`${audio}.loop = true; ${audio}.play()`)
  await waitUntil(() => local.isCurrentlyAudible())
  await run(`(() => { ${audio}.currentTime = 0.8 })()`)
  await waitUntil(() => run(`!${audio}.seeking && ${audio}.currentTime >= 0.79`))

  await navigate(0)
  await waitUntil(() => onlineView.getVisible())
  assert.equal(online.isAudioMuted(), true)
  assert.equal(await online.executeJavaScript('window.testMarker'), 'original VK page')
  const shellButton = (label, action) => run(`Array.from(document.querySelectorAll('header button'))
    .find(button => button.textContent === ${JSON.stringify(label)})${action}`)
  const hasButton = (label) => shellButton(label, '?.disabled === false')
  const clickButton = (label) => shellButton(label, '.click()')
  await online.executeJavaScript(`
    document.querySelectorAll('body > button').forEach(button => button.remove())
    const nativeControl = document.createElement('button')
    nativeControl.id = 'native-control'
    nativeControl.textContent = 'Кнопка сайта'
    nativeControl.addEventListener('click', () => { nativeControl.dataset.pressed = 'true' })
    document.body.append(nativeControl)
  `)
  await waitUntil(() => shellButton('Настройки недоступны', '?.disabled === true'))
  await clickButton('Обычный вид VK')
  await waitUntil(() => hasButton('Панель приложения'))
  assert.equal(onlineView.getBounds().y, 112)
  assert.equal(online.isAudioMuted(), true)
  assert.equal(local.isCurrentlyAudible(), true)
  assert.equal(await online.executeJavaScript('window.testMarker'), 'original VK page')
  assert.equal(await online.executeJavaScript('nativeControl.click(); nativeControl.dataset.pressed'), 'true')
  assert.equal(await run('window.vkMusic.openVkCollection("overview")'), 'unavailable')
  await clickButton('Панель приложения')
  await waitUntil(() => hasButton('Обычный вид VK'))
  assert.equal(onlineView.getBounds().y, 156)
  assert.equal(online.isAudioMuted(), true)
  assert.equal(local.isCurrentlyAudible(), true)
  assert.equal(await online.executeJavaScript('window.testMarker'), 'original VK page')

  vkAvailable = false
  await assert.rejects(online.loadURL('https://vk.com/audio?offline-fixture'))
  await waitUntil(() => hasButton('Повторить загрузку'))
  assert.equal(local.isCurrentlyAudible(), true)
  const diagnostics = await run('window.vkMusic.commandVkView("diagnostics")')
  assert.deepEqual(Object.keys(diagnostics).toSorted(), ['appVersion', 'electronVersion'])
  await navigate(3)
  await waitUntil(() => run('document.querySelector("details")?.textContent.includes("VK-VIEW-site-unavailable")'))
  await navigate(0)
  await waitUntil(() => hasButton('Повторить загрузку'))
  await clickButton('Повторить загрузку')
  await waitUntil(() => hasButton('Повторить загрузку'))
  vkAvailable = true
  await clickButton('Повторить загрузку')
  await waitUntil(() => hasButton('Включить звук VK'))
  assert.equal(online.isAudioMuted(), true)
  assert.equal(local.isCurrentlyAudible(), true)
  await clickButton('Включить звук VK')
  await waitUntil(() => !online.isAudioMuted())
  assert.equal(local.isAudioMuted(), true)

  await run('Array.from(document.querySelectorAll("header button")).find(button => button.textContent === "Закрыть VK Музыку").click()')
  await waitUntil(() => online.isDestroyed())
  assert.equal(local.isAudioMuted(), false)
}
