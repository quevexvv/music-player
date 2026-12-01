import assert from 'node:assert/strict'
import { waitUntil } from './playback.mjs'

const shell = `
  <style>
    body { margin: 0 }
    #page_header_cont { position: sticky; top: 0; z-index: 1; min-height: 32px; background: white }
    #page_layout { display: flow-root; width: min(1080px, calc(100% - 32px)); margin-inline: auto }
    #page_layout > #side_bar, #sidebar-column { float: left; width: 164px }
    #page_body { float: right; width: calc(100% - 164px) }
    #music-player { min-height: 52px }
    #music-shelves { min-height: 150vh }
    #chat_onl_wrap, #fastchat-reforged { position: fixed; right: 12px; bottom: 12px }
  </style>
  <header id="page_header_cont">
    <div id="top_search" class="TopSearch"><input aria-label="Поиск"></div>
    <button id="top_notify_btn" aria-label="Уведомления"><svg class="vkuiIcon--notification_outline_24" width="24" height="24"></svg></button>
    <div id="top_audio_player" class="top_audio_player" data-testid="TopAudioPlayer">
      <button aria-label="Воспроизвести">Воспроизвести</button>
    </div>
    <button id="account">Аккаунт</button>
  </header>
  <div id="page_layout">
    <aside id="side_bar">
      <nav id="side_bar_inner" aria-label="Разделы ВКонтакте">
        <a href="/feed">Лента</a><a href="/im">Мессенджер</a><a href="/audio">Музыка</a>
      </nav>
    </aside>
    <main id="page_body">
      <section id="music-player" class="audio_page_player2" data-testid="AudioPagePlayer">
        <div><span>Тестовый трек</span><span>Исполнитель</span></div>
        <button id="play-track">Воспроизвести</button>
        <input type="range" aria-label="Позиция в треке">
        <div role="group">
          <button id="add-track" aria-label="Добавить"><svg class="vkuiIcon--add_24" width="24" height="24"></svg></button>
          <button id="dislike-track" aria-label="Не нравится"><svg class="vkuiIcon--thumbs_down_outline_24" width="24" height="24"></svg></button>
        </div>
        <button id="music-volume" aria-label="Громкость">Громкость</button>
        <button id="broadcast-track" aria-label="Трансляция"><svg class="vkuiIcon--broadcast_24" width="24" height="24"></svg></button>
        <button id="share-track" aria-label="Поделиться"><svg class="vkuiIcon--share_outline_24" width="24" height="24"></svg></button>
      </section>
      <nav id="music-tabs" role="tablist">
        <button id="home-tab" role="tab" aria-selected="true">Главная</button>
        <button id="library-tab" role="tab" aria-selected="false">Моя музыка</button>
        <button id="overview-tab" role="tab" aria-selected="false">Обзор</button>
        <button id="radio-tab" role="tab" aria-selected="false">Радио</button>
        <button id="updates-tab" role="tab" aria-selected="false">Обновления</button>
      </nav>
      <input id="music-search" aria-label="Поиск музыки">
      <button id="music-mix">Слушать VK Микс</button>
      <aside id="music-queue">Очередь воспроизведения</aside>
      <div id="music-shelves">
        <section id="genre-shelf"><h2>Жанры</h2><button>Поп</button></section>
        <section id="social-shelf"><h2>Слушайте друг друга</h2><p>Подборка слушателя</p></section>
        <section id="editorial-shelf"><h2>Собрано редакцией</h2><p>Список композиций</p></section>
        <section id="artist-shelf"><h2>Микс по артистам</h2><p>Исполнитель</p></section>
        <div id="nested-social-shelf" class="vkuiGroup">
          <div class="vkuiGroup__inner">
            <div><span>Только в VK Музыке</span><button>Показать все</button></div>
            <div>
              <div><span>Слушайте друг друга</span></div>
              <div class="vkuiHorizontalScroll"><button>Плейлист слушателя</button></div>
            </div>
          </div>
        </div>
        <div id="nested-editorial-shelf" class="vkuiGroup">
          <div class="vkuiGroup__inner">
            <div><div><span>Собрано редакцией</span></div><button>Показать все</button></div>
            <div class="vkuiHorizontalScroll"><button>Редакционный плейлист</button></div>
          </div>
        </div>
        <section id="native-social-shelf">
          <div role="heading" aria-level="2"><span>ТОЛЬКО В VK МУЗЫКЕ</span><button>Показать все</button></div>
          <div role="heading" aria-level="2"><div><span>Слушайте друг друга</span></div></div>
          <div><div><button>Подборка слушателя</button></div></div>
        </section>
        <section id="native-editorial-shelf">
          <div role="heading" aria-level="2"><div><span>Собрано редакцией</span></div><button>Показать все</button></div>
          <div><div><button>Плейлист от редакции</button></div></div>
          <div></div>
        </section>
        <section id="unknown-shelf"><h2>Для вас</h2><h3>Слушайте друг друга</h3></section>
        <div class="audio_row">
          <span id="track-with-shelf-title">Собрано редакцией</span>
          <button id="share-row" aria-label="Поделиться"><svg class="vkuiIcon--share_outline_24" width="24" height="24"></svg></button>
        </div>
      </div>
    </main>
  </div>
  <aside id="chat_onl_wrap"><button>Быстрые чаты</button></aside>
`

export async function checkVkMusicLayout(window) {
  const run = script => window.webContents.executeJavaScript(script)
  const go = route => run(`history.pushState(null, '', ${JSON.stringify(route)})`)
  const state = () => run(`(() => {
    const visible = id => {
      const element = document.getElementById(id)
      return Boolean(element?.getClientRects().length && getComputedStyle(element).visibility === 'visible')
    }
    const content = document.getElementById('page_body').getBoundingClientRect()
    return {
      left: content.left,
      width: content.width,
      viewport: window.innerWidth,
      centered: Math.abs(content.left + content.right - document.documentElement.clientWidth) < 3,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      scrollbarColor: getComputedStyle(document.documentElement).scrollbarColor,
      side: visible('side_bar'),
      socialNav: visible('social-navigation'),
      chat: visible('chat_onl_wrap'),
      newChat: visible('fastchat-reforged'),
      siteSearch: visible('top_search'),
      notifications: visible('top_notify_btn'),
      headerPlayer: visible('top_audio_player'),
      removedTabs: ['radio-tab', 'updates-tab'].map(visible),
      optionalActions: ['broadcast-track', 'share-track'].map(visible),
      extraShelves: ['social-shelf', 'editorial-shelf', 'artist-shelf'].map(visible),
      nestedShelves: ['nested-social-shelf', 'nested-editorial-shelf', 'native-social-shelf', 'native-editorial-shelf'].map(visible),
      controls: [
        'account', 'music-tabs', 'home-tab', 'library-tab', 'overview-tab', 'music-search', 'music-mix', 'play-track',
        'music-queue', 'music-volume', 'add-track', 'dislike-track', 'share-row', 'genre-shelf', 'unknown-shelf',
        'track-with-shelf-title',
      ].every(visible),
    }
  })()`)

  await go('/feed')
  await run(`document.body.innerHTML = ${JSON.stringify(shell)}`)
  const normal = await state()
  assert.equal(normal.scrollbarColor, 'auto')
  assert.ok(normal.side && normal.chat && normal.siteSearch && normal.notifications && normal.headerPlayer && normal.controls)
  assert.deepEqual(normal.optionalActions, [true, true])
  assert.deepEqual(normal.extraShelves, [true, true, true])
  assert.deepEqual(normal.nestedShelves, [true, true, true, true])
  assert.deepEqual(normal.removedTabs, [true, true])

  await go('/audio')
  const focused = await waitUntil(async () => {
    const current = await state()
    return !current.side && !current.chat && !current.siteSearch && !current.notifications && !current.headerPlayer && current
  }, 'Music mode did not hide the site chrome or the duplicate player.')
  assert.ok(focused.controls && focused.centered && !focused.overflow)
  assert.equal(focused.scrollbarColor, 'rgb(104, 107, 114) rgb(32, 33, 36)')
  assert.ok(focused.left < normal.left - 50, 'Music content still reserves the sidebar space.')
  await waitUntil(async () => {
    const current = await state()
    return current.optionalActions.every(visible => !visible) && current.extraShelves.every(visible => !visible)
  }, 'The music overview kept secondary player actions or recommendation shelves.')
  await waitUntil(async () => {
    const current = await state()
    return current.nestedShelves.every(visible => !visible) && current.removedTabs.every(visible => !visible) && current.controls
  }, 'Nested social and editorial shelves did not disappear or hid other music controls.')

  await run('window.scrollTo(0, 400)')
  await waitUntil(async () => (await state()).headerPlayer, 'The header player did not return after scrolling below the main player.')
  await run('window.scrollTo(0, 0)')
  await waitUntil(async () => !(await state()).headerPlayer, 'Both players were visible after scrolling back to the main player.')

  await run(`(() => {
    window.fixtureCompactPlayer = document.getElementById('top_audio_player')
    window.fixtureCompactPlayer.remove()
  })()`)
  await waitUntil(() => run('!document.documentElement.hasAttribute("data-vk-music-main-player-visible")'),
    'Removing the compact player left stale visibility state.')
  await run('document.getElementById("page_header_cont").prepend(window.fixtureCompactPlayer); void 0')
  await waitUntil(() => run('document.documentElement.hasAttribute("data-vk-music-main-player-visible")'),
    'The main player did not hide the reinserted compact player.')

  await run(`(() => {
    document.getElementById('home-tab').setAttribute('aria-selected', 'false')
    document.getElementById('library-tab').setAttribute('aria-selected', 'true')
  })()`)
  await waitUntil(async () => {
    const current = await state()
    return current.extraShelves.every(Boolean) && current.nestedShelves.every(Boolean) && current.removedTabs.every(visible => !visible)
  }, 'Choosing My Music on the same route did not restore its recommendation shelves.')
  await run(`(() => {
    document.getElementById('library-tab').setAttribute('aria-selected', 'false')
    document.getElementById('overview-tab').setAttribute('aria-selected', 'true')
  })()`)
  await go('/audios123456?section=explore')
  await waitUntil(async () => {
    const current = await state()
    return current.extraShelves.every(visible => !visible) && current.nestedShelves.every(visible => !visible) && current.controls
  }, 'Choosing Overview did not simplify the recognized recommendation shelves.')
  await go('/audio?section=search&q=test')
  await waitUntil(async () => {
    const current = await state()
    return current.extraShelves.every(Boolean) && current.removedTabs.every(visible => !visible) && current.controls
  }, 'Search did not keep its content and the simplified navigation.')
  await run(`(() => {
    document.getElementById('overview-tab').setAttribute('aria-selected', 'false')
    document.getElementById('home-tab').setAttribute('aria-selected', 'true')
  })()`)
  await go('/audios123456?section=main')
  await waitUntil(async () => (await state()).extraShelves.every(visible => !visible),
    'Returning to the music home tab did not simplify it.')

  await run(`(() => {
    document.getElementById('chat_onl_wrap').outerHTML = '<aside id="fastchat-reforged"><button>Быстрые чаты</button></aside>'
    const sidebar = document.getElementById('side_bar')
    const column = document.createElement('div')
    column.id = 'sidebar-column'
    sidebar.before(column)
    column.append(sidebar)
  })()`)
  await go('/audios123456?section=all')
  const overview = await waitUntil(async () => {
    const current = await state()
    return !current.side && !current.newChat && current.extraShelves.every(Boolean) && current
  }, 'The account music overview kept the nested sidebar or quick chats, or lost its recommendation shelves.')
  assert.ok(overview.controls && overview.centered)

  await run(`(() => {
    document.getElementById('page_body').prepend(document.getElementById('side_bar'))
    document.getElementById('sidebar-column').remove()
  })()`)
  const unknown = await waitUntil(async () => {
    const current = await state()
    return current.side && current.width === normal.width && current
  }, 'A sidebar inside the music content was hidden or the unfamiliar layout was resized.')
  assert.ok(unknown.controls)
  await run(`document.getElementById('page_layout').prepend(document.getElementById('side_bar'))`)

  await run(`(() => {
    const sidebar = document.getElementById('side_bar')
    sidebar.querySelector('nav').id = 'social-navigation'
    sidebar.removeAttribute('id')
  })()`)
  await waitUntil(async () => {
    const current = await state()
    return !current.socialNav && current.controls
  }, 'An id-less VK social navigation remained visible on the music route.')

  await go('/login')
  const restored = await waitUntil(async () => {
    const current = await state()
    return current.socialNav && current.newChat && current.siteSearch && current.notifications && current.headerPlayer &&
      current.optionalActions.every(Boolean) && current.extraShelves.every(Boolean) && current.removedTabs.every(Boolean) && current
  }, 'Leaving VK Music did not restore the site controls.')
  assert.equal(restored.left, normal.left)
  assert.equal(restored.width, normal.width)
  assert.equal(restored.scrollbarColor, normal.scrollbarColor)

  await checkReservedSidebarColumn(window, run, go, state)
  await checkNativeDesktopShell(run, go)
}

async function checkNativeDesktopShell(run, go) {
  const desktop = `
    <style>
      body { margin: 0 }
      #page_header_cont { position: sticky; top: 0; height: 40px; z-index: 1 }
      #page_header { display: flex; margin: 0; padding: 0; list-style: none }
      #page_layout { width: calc(100% - 32px); margin-inline: auto }
      .LayoutWrapper__body--fixture { display: flex }
      #layout_sidebar { flex: 0 0 164px }
      #page_body { flex: 0 0 calc(100% - 164px); min-height: 175vh }
      [data-testid="AudioPagePlayer"] { height: 56px }
    </style>
    <header id="page_header_cont">
      <ul id="page_header">
        <li id="native-notifications"><button><svg class="vkuiIcon--notification_outline_24"></svg></button></li>
        <li id="native-compact" class="TopNavigation__player--fixture"><div id="top_audio_layer_place"></div><button>Пауза</button></li>
        <li id="native-account"><button>Аккаунт</button></li>
      </ul>
    </header>
    <div id="page_layout">
      <div class="LayoutWrapper__body--fixture">
        <div id="layout_sidebar" class="LayoutWrapper__sidebar--fixture"></div>
        <div id="page_body" class="LayoutWrapper__content--fixture"><div id="spa_layout_content"></div></div>
      </div>
    </div>`
  await run(`document.body.innerHTML = ${JSON.stringify(desktop)}`)
  const nativeState = () => run(`(() => {
    const visible = id => Boolean(document.getElementById(id).getClientRects().length)
    const content = document.getElementById('page_body').getBoundingClientRect()
    return {
      left: content.left,
      centered: Math.abs(content.left + content.right - document.documentElement.clientWidth) < 3,
      sidebar: document.getElementById('layout_sidebar').getBoundingClientRect().width,
      bell: visible('native-notifications'), compact: visible('native-compact'), account: visible('native-account'),
    }
  })()`)
  const before = await nativeState()
  assert.equal(before.sidebar, 164)
  await go('/audio')
  const focused = await waitUntil(async () => {
    const current = await nativeState()
    return current.sidebar === 0 && current.centered && !current.bell && current
  }, 'The native desktop shell kept a blank left slot or the notification bell before mounting the player.')
  assert.ok(focused.account && focused.compact && focused.left < before.left - 140)

  await run(`document.getElementById('spa_layout_content').innerHTML =
    '<section data-testid="AudioPagePlayer"><button>Пауза</button></section>'`)
  await waitUntil(async () => !(await nativeState()).compact, 'The native header duplicated the main player.')

  await run(`(() => {
    const sticky = document.createElement('div')
    sticky.id = 'native-sticky'
    sticky.style.cssText = 'position:fixed; top:40px; inset-inline:24px'
    sticky.innerHTML = '<section data-testid="AudioPagePlayer"><button>Пауза</button></section>'
    document.getElementById('spa_layout_content').append(sticky)
    window.scrollTo(0, 400)
  })()`)
  await waitUntil(() => run('scrollY > 200'), 'The native desktop fixture did not scroll.')
  await waitUntil(async () => !(await nativeState()).compact, 'The visible sticky music player did not suppress its duplicate.')
  await run('document.getElementById("native-sticky").remove()')
  await waitUntil(async () => (await nativeState()).compact, 'The header player did not return with both main players out of view.')
}

async function checkReservedSidebarColumn(window, run, go, state) {
  await run(`(() => {
    const layout = document.getElementById('page_layout')
    const sidebar = document.getElementById('social-navigation').parentElement
    const body = document.getElementById('page_body')
    const columns = document.createElement('div')
    const sidebarColumn = document.createElement('div')
    const nestedSidebar = document.createElement('div')
    nestedSidebar.append(sidebar)
    sidebarColumn.append(nestedSidebar)
    const musicColumn = document.createElement('div')
    const nestedMusic = document.createElement('div')
    nestedMusic.append(body)
    musicColumn.append(nestedMusic)
    body.style.cssText = 'float:none; width:100%'
    columns.append(sidebarColumn, musicColumn)
    layout.replaceChildren(columns)
  })()`)
  const contents = window.webContents
  const zoom = contents.getZoomFactor()
  for (const display of ['grid', 'flex']) {
    await run(`(() => {
      const columns = document.getElementById('page_layout').firstElementChild
      const [sidebar, music] = columns.children
      columns.style.cssText = 'display:${display}; column-gap:12px; grid-template-columns:164px minmax(0, 1fr)'
      sidebar.style.flex = '0 0 164px'
      music.style.cssText = 'grid-column:2; flex:0 0 calc(100% - 176px)'
    })()`)
    const initial = await state()
    assert.ok(initial.socialNav && !initial.centered)
    await go('/audio')
    const wide = await waitUntil(async () => {
      const current = await state()
      return !current.socialNav && current.centered && !current.overflow && current
    }, `The hidden sidebar still reserved a ${display} column in the music view.`)
    assert.ok(wide.controls && wide.left < initial.left - 120 && wide.width > initial.width + 100)

    // Narrow the CSS viewport without depending on hidden-window configure events on Wayland.
    contents.setZoomFactor(zoom * 1.25)
    try {
      const narrow = await waitUntil(async () => {
        const current = await state()
        return current.width < wide.width - 90 && current.centered && !current.overflow && current
      }, `The music column did not remain centered in the narrower ${display} viewport.`)
      assert.ok(narrow.controls && !narrow.socialNav)
      await go('/login')
      const restored = await waitUntil(async () => {
        const current = await state()
        return current.socialNav && !current.centered && current
      }, `The original ${display} layout and social navigation did not return outside VK Music.`)
      assert.ok(restored.controls && restored.left > narrow.left + 120 && restored.width < narrow.width - 100)
    } finally {
      contents.setZoomFactor(zoom)
    }
    await waitUntil(async () => Math.abs((await state()).viewport - initial.viewport) <= 2,
      'The test viewport did not restore its width.')
  }
}
