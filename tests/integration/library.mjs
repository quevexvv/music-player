import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import console from 'node:console'
import process from 'node:process'
import { URL } from 'node:url'
import { once } from 'node:events'
import { mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout } from 'node:timers/promises'
import { app, dialog, shell } from 'electron'

const query = { search: '', album: '', playlist: '' }
const cover = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jM1YAAAAASUVORK5CYII=', 'base64')

function syncSafe(size) {
  return Buffer.from([size >> 21, size >> 14 & 127, size >> 7 & 127, size & 127])
}

function frame(id, data) {
  return Buffer.concat([Buffer.from(id), syncSafe(data.length), Buffer.alloc(2), data])
}

async function taggedMp3() {
  const sample = await readFile(new URL('../fixtures/direct-mp3.mp3', import.meta.url))
  const originalTagSize = sample.subarray(6, 10).reduce((length, byte) => length * 128 + byte, 0)
  const frames = Buffer.concat([
    frame('TIT2', Buffer.from('\x03Вечерний сигнал')),
    frame('TPE1', Buffer.from('\x03Исполнитель')),
    frame('TALB', Buffer.from('\x03Тестовый альбом')),
    frame('APIC', Buffer.concat([Buffer.from([3]), Buffer.from('image/png\0\x03\0'), cover])),
  ])
  return Buffer.concat([Buffer.from('ID3\x04\0\0'), syncSafe(frames.length), frames, sample.subarray(10 + originalTagSize)])
}

async function until(check) {
  for (let iteration = 0; iteration < 150; iteration++) {
    const result = await check()
    if (result) return result
    await setTimeout(30)
  }
  assert.fail('Library UI or index did not reach the expected state.')
}

async function capture(window, directory, name) {
  if (!directory) return
  const image = await window.capturePage()
  await writeFile(join(directory, name + '.png'), image.toPNG())
}

async function checkLargeIndex(window, root, screenshots) {
  const db = new DatabaseSync(join(app.getPath('userData'), 'library.sqlite'))
  try {
    const folder = db.prepare('SELECT id FROM folders WHERE path = ?').get(root).id
    const insert = db.prepare(`
      INSERT INTO tracks VALUES (?, ?, ?, ?, '', '', ?, '', 1, NULL, 0, 0, 0, 1)
    `)
    db.exec('BEGIN')
    for (let index = 0; index < 10_000; index++) {
      const key = String(index).padStart(5, '0')
      insert.run('demo-' + key, folder, join(root, key + '.mp3'), 'Композиция ' + key, 'композиция ' + key)
    }
    db.exec('COMMIT')
  } finally {
    db.close()
  }

  const measured = await window.webContents.executeJavaScript(`
    (async () => {
      const input = document.querySelector('input[aria-label="Поиск по трекам"]')
      const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      const measure = (query, check) => new Promise((resolve, reject) => {
        const start = performance.now()
        const timer = setTimeout(() => { observer.disconnect(); reject(new Error('Timed out measuring search.')) }, 3000)
        const observer = new MutationObserver(() => {
          if (!check()) return
          clearTimeout(timer)
          observer.disconnect()
          requestAnimationFrame(() => resolve(performance.now() - start))
        })
        observer.observe(document.querySelector('main'), { subtree: true, childList: true, characterData: true })
        value.call(input, query)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const pages = () => [...document.querySelectorAll('main button')].some(
        button => button.textContent.trim() === 'Показать ещё')
      const first = await measure('Композиция', pages)
      const rows = document.querySelectorAll('main li button strong').length
      const firstTrack = document.querySelector('main li button strong')
      Array.from(document.querySelectorAll('main button')).find(button => button.textContent.trim() === 'Показать ещё').click()
      await new Promise(resolve => {
        const observer = new MutationObserver(() => {
          if (document.querySelectorAll('main li button strong').length === 120) {
            observer.disconnect()
            resolve()
          }
        })
        observer.observe(document.querySelector('main'), { subtree: true, childList: true })
      })
      const appended = document.querySelector('main li button strong') === firstTrack
      const search = await measure('Композиция 06499', () => !pages() &&
        document.querySelector('main li button strong')?.textContent === 'Композиция 06499')
      return { first, search, rows, appended }
    })()
  `)
  assert.equal(measured.rows, 60)
  assert.equal(measured.appended, true)
  console.log('Library UI with 10,000 synthetic tracks:', JSON.stringify(measured))
  await capture(window, screenshots, '06-large-index-search')
}

export async function checkLibrary(window) {
  const run = (script, gesture = false) => window.webContents.executeJavaScript(script, gesture)
  const command = (type, fields) => run(`window.vkMusic.commandLibrary(${JSON.stringify({ type, ...fields })})`)
  const snapshot = () => command('page', { query, offset: 0 })
  const offline = () => run('document.querySelectorAll("nav button")[1].click()')
  const screenshots = process.env.VK_LIBRARY_SCREENSHOTS
  if (screenshots) await mkdir(screenshots, { recursive: true })
  await offline()
  await until(() => run('document.querySelector("main").textContent.includes("пока нет треков")'))
  await capture(window, screenshots, '01-empty')

  const root = join(app.getPath('userData'), 'music')
  await mkdir(root)
  const tagged = await taggedMp3()
  const located = join(root, 'Сигнал.mp3')
  const untagged = await readFile(new URL('../fixtures/direct-mp3.mp3', import.meta.url))
  const missing = join(root, 'Без тегов.mp3')
  await Promise.all([writeFile(located, tagged), writeFile(missing, untagged), writeFile(join(root, 'broken.mp3'), 'broken')])
  const original = dialog.showOpenDialog
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] })
  try {
    await run('Array.from(document.querySelectorAll("main button")).find(b => b.textContent === "Добавить папку").click()')
    await until(async () => (await snapshot()).total === 2)
  } finally {
    dialog.showOpenDialog = original
  }
  const { tracks } = await snapshot()
  const [plain, known] = tracks
  assert.equal(plain.title, 'Без тегов')
  assert.equal(plain.artwork, null)
  assert.deepEqual([known.title, known.artist, known.album], ['Вечерний сигнал', 'Исполнитель', 'Тестовый альбом'])
  const art = await window.webContents.session.fetch(known.artwork)
  assert.equal(art.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await art.arrayBuffer()), cover)
  const mediaUrl = `vk-local-audio://library/track/${known.id}`
  const media = await window.webContents.session.fetch(mediaUrl, { headers: { Range: 'bytes=0-7' } })
  assert.equal(media.status, 206)
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), tagged.subarray(0, 8))
  assert.equal((await command('page', { query: { ...query, search: 'СИГНАЛ', album: 'АЛЬБОМ' }, offset: 0 })).total, 1)
  await assert.rejects(command('play', { track: '../../secret', query }), /Invalid library identifier/)
  await until(() => run('Boolean(document.querySelector("main img")?.naturalWidth)'))
  await capture(window, screenshots, '02-list')
  await run('Array.from(document.querySelectorAll("main button")).find(b => b.textContent === "Сетка").click()')
  await capture(window, screenshots, '03-grid')

  await run(`(() => {
    const button = [...document.querySelectorAll('main strong')]
      .find(el => el.textContent === ${JSON.stringify(known.title)}).closest('button')
    button.focus()
    button.click()
  })()`, true)
  await until(() => run('document.querySelector("audio")?.currentTime > 0'))
  // Dispatch the end event while the repeat IPC is still pending, then let the next file end naturally.
  await run(`(() => {
    const audio = document.querySelector('audio')
    audio.pause()
    const repeat = document.querySelector('select[aria-label="Повтор"]')
    repeat.value = 'all'
    repeat.dispatchEvent(new Event('change', { bubbles: true }))
    audio.dispatchEvent(new Event('ended', { bubbles: true }))
  })()`)
  await until(async () => {
    const queue = await command('queue')
    return queue.track?.id === plain.id && queue.repeat === 'all'
  })
  await until(() => run(`document.querySelector('audio')?.src === ${JSON.stringify(mediaUrl)} &&
    document.querySelector('audio').currentTime > 0`))
  await run('(() => { const audio = document.querySelector("audio"); audio.pause(); audio.currentTime = 0.4 })()')
  await until(async () => Math.abs((await command('queue')).position - 0.4) < 0.02)
  const playlist = await command('create-playlist', { name: 'Вечер' })
  await command('add-track', { id: playlist, track: known.id })
  await command('add-track', { id: playlist, track: plain.id })

  const reloaded = once(window.webContents, 'did-finish-load')
  window.reload()
  await reloaded
  await until(() => run('document.querySelector("audio")?.currentTime >= 0.39'))
  assert.equal(await run('document.querySelector("audio").paused'), true)
  assert.equal((await command('queue')).repeat, 'all')
  await unlink(missing)
  await until(async () => (await snapshot()).tracks.every(({ id }) => id !== plain.id))
  assert.equal((await command('page', { query: { ...query, playlist }, offset: 0 })).total, 1)
  await until(() => run('!document.querySelector("main").textContent.includes("Без тегов")'))
  assert.equal(await run('document.querySelector("main li button strong").parentElement.textContent.includes("Тестовый альбом")'), false)
  await capture(window, screenshots, '04-after-removal')
  if (screenshots) {
    window.webContents.enableDeviceEmulation({
      screenPosition: 'desktop', viewSize: { width: 560, height: 680 }, deviceScaleFactor: 1, scale: 1,
    })
    await until(() => run('window.innerWidth === 560 && document.querySelector("main").getBoundingClientRect().width <= 560'))
    await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    const narrow = await window.webContents.capturePage({ x: 0, y: 0, width: 560, height: 680 })
    await writeFile(join(screenshots, '05-narrow.png'), narrow.toPNG())
    window.webContents.disableDeviceEmulation()
  }
  const folder = (await command('state')).folders[0].id
  await rename(root, root + '-offline')
  await command('scan', { id: folder })
  await until(async () => (await command('state')).folders[0]?.state === 'unavailable')
  assert.equal((await window.webContents.session.fetch(mediaUrl)).status, 404)
  await rename(root + '-offline', root)
  await command('scan', { id: folder })
  await until(async () => (await snapshot()).tracks.find(({ id }) => id === known.id)?.available === true)
  const moveToTrash = shell.trashItem
  const confirmTrash = dialog.showMessageBox
  const recycled = join(app.getPath('userData'), 'recycled.mp3')
  let confirm = false
  let moves = 0
  shell.trashItem = async (path) => {
    moves++
    assert.equal(path, await realpath(located))
    await rename(path, recycled)
  }
  dialog.showMessageBox = async (_window, options) => {
    assert.equal(options.defaultId, 0)
    assert.equal(options.detail, 'Сигнал.mp3')
    return { response: confirm ? 1 : 0 }
  }
  try {
    await command('trash-track', { track: known.id })
    assert.equal(moves, 0)
    assert.deepEqual(await readFile(located), tagged)
    confirm = true
    await run(`document.querySelector('main button[aria-label="Удалить: Вечерний сигнал"]').click()`)
    await until(async () => (await snapshot()).total === 0)
    assert.equal(moves, 1)
    assert.equal((await command('queue')).track, null)
    assert.deepEqual(await readFile(recycled), tagged)
  } finally {
    dialog.showMessageBox = confirmTrash
    shell.trashItem = moveToTrash
  }
  await rename(recycled, located)
  await until(async () => (await snapshot()).tracks.some(({ id }) => id === known.id))
  if (screenshots) await checkLargeIndex(window, await realpath(root), screenshots)
  await command('remove-folder', { id: folder })
  assert.equal((await snapshot()).total, 0)
  assert.deepEqual(await readFile(located), tagged)
}
