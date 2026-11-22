import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout } from 'node:timers/promises'
import { MessageChannelMain, session, webContents } from 'electron'

async function command(contents, command) {
  const { port1, port2 } = new MessageChannelMain()
  const deadline = Date.now() + 3000
  try {
    const reply = once(port1, 'message', { signal: globalThis.AbortSignal.timeout(3000) })
    port1.start()
    contents.mainFrame.postMessage('vk-music:page-request', {
      command, url: contents.getURL(), deadline,
    }, [port2])
    const [message] = await reply
    return message.data
  } finally {
    port1.close()
  }
}

export async function checkVkLifecycle(window) {
  const url = 'https://vk.com/audio'
  const browserSession = session.fromPartition('vk', { cache: false })
  browserSession.protocol.handle('https', () => new globalThis.Response('<main></main>', {
    headers: { 'content-type': 'text/html' },
  }))
  const run = script => window.webContents.executeJavaScript(script)
  const invoke = command => run(`window.vkMusic.commandVkView(${JSON.stringify(command)})`)
  const fill = (contents, label) => contents.executeJavaScript(`
    document.querySelector('main').innerHTML = '<button>${label}</button>'
    document.querySelector('main button').onclick = () => {
      document.documentElement.dataset.clicks = Number(document.documentElement.dataset.clicks ?? 0) + 1
    }
    void 0
  `)
  const snapshots = () => run('window.vkSnapshots.splice(0)')
  const inspect = () => run('window.vkMusic.commandVkMusic("inspect")')
  const next = async (matches) => {
    const expires = Date.now() + 4000
    do {
      const seen = await snapshots()
      if (seen.some(matches)) return
      await setTimeout(40)
    } while (Date.now() < expires)
    assert.fail('Timed out waiting for the VK adapter snapshot')
  }

  await run(`
    window.vkSnapshots = []
    window.stopVkSnapshots = window.vkMusic.onVkMusicChanged(value => window.vkSnapshots.push(value))
    void 0
  `)
  try {
    await invoke('show')
    await invoke('open')
    let contents = webContents.getAllWebContents().find(contents => contents.getURL() === url)
    assert.ok(contents)
    await next(value => value?.state.controls.mix === 'missing')
    await fill(contents, 'Слушать VK Микс')
    await next(value => value?.state.mix === 'paused')
    await contents.executeJavaScript('history.pushState(null, "", "/audio?fixture=other")')
    let cleared = false
    await next(value => {
      if (value === undefined) cleared = true
      return cleared && value?.state.mix === 'paused'
    })
    await setTimeout(1100)
    assert.deepEqual(await snapshots(), [])
    const toggle = await run('window.vkMusic.commandVkMusic("toggle-mix")')
    assert.equal(toggle.dispatched, true)
    assert.equal(toggle.failure, 'not-confirmed')
    assert.equal(await contents.executeJavaScript('document.documentElement.dataset.clicks'), '1')

    await contents.loadURL(`${url}?fixture=reload`)
    await next(value => value?.state.controls.mix === 'missing')
    await contents.executeJavaScript(`
      document.querySelector('main').innerHTML =
        '<nav><a id="overview" role="tab" href="/audios123456?section=all">Обзор</a></nav>' +
        '<a id="for-you" href="/audio?fixture=for-you"><span data-testid="RecomsAlgoritmCard_Title">Для вас</span></a>' +
        '<h3>Плейлисты дня</h3><div role="heading" aria-level="2">Жанры</div>'
      document.querySelector('#overview').onclick = event => {
        event.preventDefault()
        history.pushState(null, '', event.currentTarget.href)
      }
      document.querySelector('#for-you').onclick = event => {
        event.preventDefault()
        history.pushState(null, '', event.currentTarget.href)
        document.documentElement.dataset.collection = 'opened'
      }
      void 0
    `)
    await next(value => value?.state.collections.forYou === 'open')
    const collections = await inspect()
    assert.deepEqual(collections.state.collections, {
      forYou: 'open', discoveries: 'unavailable', newReleases: 'unavailable', dailyPlaylists: 'locate', genres: 'locate',
    })
    assert.equal(await run('window.vkMusic.openVkCollection("overview")'), 'open')
    assert.equal(contents.getURL(), 'https://vk.com/audios123456?section=all')
    assert.equal((await inspect()).state.collections.genres, 'locate')
    assert.equal(await run('window.vkMusic.openVkCollection("genres")'), 'locate')
    assert.equal(await run('window.vkMusic.openVkCollection("newReleases")'), 'unavailable')
    assert.equal(await run('window.vkMusic.openVkCollection("https://example.com/audio")'), 'unavailable')
    assert.equal(await run('window.vkMusic.openVkCollection("forYou")'), 'open')
    assert.equal(contents.getURL(), `${url}?fixture=for-you`)
    assert.equal(await contents.executeJavaScript('document.documentElement.dataset.collection'), 'opened')
    await next(value => value?.state.collections.forYou === 'open')
    await invoke('logout')
    await next(value => value === undefined)
    assert.equal((await inspect()).failure, 'no-view')
    await invoke('open')
    contents = webContents.getAllWebContents().find(contents => contents.getURL() === url)
    assert.ok(contents)
    const fresh = await inspect()
    assert.equal(fresh.state.controls.mix, 'missing')
    assert.equal(fresh.state.collections.forYou, 'unavailable')
  } finally {
    await run('window.stopVkSnapshots()')
    await invoke('close')
    await invoke('hide')
    browserSession.protocol.unhandle('https')
    const reloaded = once(window.webContents, 'did-finish-load')
    window.reload()
    await reloaded
  }
}

export async function checkVkMix(contents) {
  await contents.executeJavaScript(`
    document.body.innerHTML = \`
      <button id="regular" aria-label="Воспроизвести"></button>
      <button id="hidden" style="visibility: hidden" data-testid="AudioStreamMix_TogglePlayingAction"></button>
      <div id="mix" role="button" tabindex="0" aria-label="Слушать VK Микс">♪</div>
      <span id="settings-label">Настройки VK Микса</span>
      <button id="settings" aria-labelledby="settings-label">⚙</button>
    \`
    document.getElementById('mix').addEventListener('click', (event) => {
      const button = event.currentTarget
      const playing = button.getAttribute('aria-pressed') === 'true'
      button.setAttribute('aria-pressed', String(!playing))
      button.setAttribute('aria-label', playing ? 'Слушать VK Микс' : 'Приостановить VK Микс')
    })
    for (const id of ['regular', 'hidden', 'settings']) {
      document.getElementById(id).addEventListener('click', (event) => { event.currentTarget.dataset.clicked = 'true' })
    }
  `)

  assert.equal((await command(contents, 'inspect')).state.mix, 'paused')
  assert.equal((await command(contents, 'toggle-mix')).dispatched, true)
  assert.equal((await command(contents, 'inspect')).state.mix, 'playing')
  assert.equal((await command(contents, 'toggle-mix')).dispatched, true)
  assert.equal((await command(contents, 'inspect')).state.mix, 'paused')
  const unconfirmed = await command(contents, 'open-mix-settings')
  assert.equal(unconfirmed.dispatched, true)
  assert.equal(unconfirmed.failure, 'not-confirmed')
  assert.deepEqual(await contents.executeJavaScript(
    "['regular', 'hidden', 'settings'].map(id => document.getElementById(id).dataset.clicked ?? null)",
  ), [null, null, 'true'])

  await contents.executeJavaScript(`
    document.body.innerHTML = \`
      <button id="regular" aria-label="Воспроизвести"></button>
      <nav>VK Микс</nav>
      <article id="mix-tile">
        <div id="mix" tabindex="0" aria-label="Воспроизвести"></div>
        <div>
          <h2>Слушать VK Микс</h2>
          <p>Музыкальные рекомендации для вас</p>
        </div>
        <button id="tile-settings" aria-label="Настроить рекомендации"><svg width="18" height="18"></svg></button>
      </article>
      <div id="initial-mix-settings" hidden>
        <button data-testid="MusicMixSettings_Option">Грустно</button>
        <button data-testid="MusicMixSettings_SaveOptionsAction">Применить</button>
      </div>
    \`
    document.getElementById('mix').addEventListener('click', (event) => {
      const control = event.currentTarget
      const playing = control.getAttribute('aria-label') === 'Пауза'
      control.setAttribute('aria-label', playing ? 'Воспроизвести' : 'Пауза')
      document.querySelector('h2').textContent = playing ? 'Слушать VK Микс' : 'VK Микс'
    })
    for (const id of ['regular', 'tile-settings']) {
      document.getElementById(id).addEventListener('click', (event) => {
        event.currentTarget.dataset.clicked = 'true'
      })
    }
    document.getElementById('tile-settings').addEventListener('click', () => {
      setTimeout(() => { document.getElementById('initial-mix-settings').hidden = false }, 50)
    }, { once: true })
  `)
  assert.equal((await command(contents, 'toggle-mix')).dispatched, true)
  assert.equal((await command(contents, 'inspect')).state.mix, 'playing')
  assert.equal((await command(contents, 'toggle-mix')).dispatched, true)
  assert.equal((await command(contents, 'inspect')).state.mix, 'paused')
  assert.equal(await contents.executeJavaScript("document.getElementById('regular').dataset.clicked ?? null"), null)
  const opened = await command(contents, 'open-mix-settings')
  assert.equal(opened.failure, undefined)
  assert.equal(opened.state.mixSettingsOpen, true)
  assert.equal(await contents.executeJavaScript("document.getElementById('tile-settings').dataset.clicked"), 'true')
  assert.equal((await command(contents, 'open-mix-settings')).dispatched, false)
  await contents.executeJavaScript("document.getElementById('initial-mix-settings').remove()")
  await contents.executeJavaScript("document.getElementById('mix').remove()")
  const unavailable = await command(contents, 'toggle-mix')
  assert.equal(unavailable.failure, 'tile-without-control')
  assert.deepEqual(unavailable.probe.kinds, ['settings'])

  await contents.executeJavaScript(`
    const tile = document.getElementById('mix-tile')
    const play = document.createElement('button')
    play.setAttribute('aria-label', 'Воспроизвести')
    tile.prepend(play)
    const settings = document.getElementById('tile-settings')
    const panel = document.createElement('div')
    panel.innerHTML = '<button id="apply-mix" data-testid="MusicMixSettings_SaveOptionsAction">Применить</button>' +
      '<button id="mix-option" data-testid="MusicMixSettings_Option" data-testactive="false">Грустно</button>' +
      '<button id="cancel-mix">Отменить</button>'
    panel.hidden = true
    document.body.append(panel)
    const open = () => { panel.hidden = false }
    settings.addEventListener('click', open)
    let saved = false
    const option = panel.querySelector('#mix-option')
    option.onclick = () => { option.dataset.testactive = String(option.dataset.testactive !== 'true') }
    panel.querySelector('#cancel-mix').onclick = () => {
      option.dataset.testactive = String(saved)
      panel.hidden = true
    }
    panel.firstElementChild.addEventListener('click', () => {
      saved = option.dataset.testactive === 'true'
      panel.hidden = true
      const obsoleteDescription = tile.querySelector('p')
      document.body.append(obsoleteDescription)
      const selection = document.createElement('div')
      const configured = document.createElement('button')
      configured.id = 'configured-mix'
      configured.textContent = 'Грустно'
      configured.addEventListener('click', open)
      const dismiss = document.createElement('button')
      dismiss.setAttribute('aria-label', 'Убрать настройку')
      dismiss.addEventListener('click', () => { selection.dataset.cleared = 'true' })
      selection.replaceChildren(configured, dismiss)
      settings.replaceWith(selection)
    })
  `)
  assert.equal((await command(contents, 'open-mix-settings')).dispatched, true)
  assert.equal(await contents.executeJavaScript('!document.getElementById("apply-mix").parentElement.hidden'), true)
  await contents.executeJavaScript('document.getElementById("mix-option").click(); document.getElementById("apply-mix").click()')
  for (const label of ['Грустно', 'Музыка на русском', 'Something new']) {
    await contents.executeJavaScript(`
      document.getElementById('configured-mix').textContent = ${JSON.stringify(label)}
      document.getElementById('apply-mix').parentElement.hidden = true
    `)
    assert.equal((await command(contents, 'open-mix-settings')).dispatched, true, label)
    assert.equal(await contents.executeJavaScript('!document.getElementById("apply-mix").parentElement.hidden'), true)
    assert.equal(await contents.executeJavaScript('document.getElementById("mix-option").dataset.testactive'), 'true')
    await contents.executeJavaScript('document.getElementById("mix-option").click(); document.getElementById("cancel-mix").click()')
    assert.equal(await contents.executeJavaScript('Boolean(document.querySelector("[data-cleared]"))'), false)
  }
}
