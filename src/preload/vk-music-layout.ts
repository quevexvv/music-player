/// <reference lib="dom" />

import { isVkMusicPage } from '../shared/vk-navigation'
import { vkHeaderPlayer } from './vk-track-player'

const sidebar = ':is(#side_bar, .side_bar)'
const musicBody = '#page_body, #content > .audio_page_layout'
const nativeLayoutBody = '[class*="LayoutWrapper__body--"]'
const nativeContent = '#page_body[class*="LayoutWrapper__content--"]'
const nativeSidebar = '#layout_sidebar[class*="LayoutWrapper__sidebar--"]'
const header = ':is(#page_header_cont, #top_nav)'
const navItem = '#top_nav > .HeaderNav__item:not(:has(#top_profile_link, .TopProfile))'
const socialNav = ':is(nav, [role="navigation"])' +
  ':has(a:is([href="/feed"], [href^="/feed?"]))' +
  ':has(a:is([href="/im"], [href^="/im?"]))' +
  ':has(a:is([href="/audio"], [href^="/audio?"], [href^="/audios"]))'
const navLandmarks = `${sidebar}, ${socialNav}`
const protectedShell = `${musicBody}, ${header}, #top_profile_link, .TopProfile`
const mainRegion = 'main, [role="main"]'
const protectedElements = `${protectedShell}, ${mainRegion}`
const headerSearch = ':is(.TopSearch, #ts_wrap, .ts_wrap, [role="search"]:has(input[placeholder="Поиск" i]))'
const headerNotice = ':is(#top_notify_btn, button[aria-label="Уведомления" i], [role="button"][aria-label="Уведомления" i])'
const modernHeaderNotice = '#page_header > li:has(> button svg.vkuiIcon--notification_outline_24)'
const mainVisibleAttribute = 'data-vk-music-main-player-visible'
const shellAttribute = 'data-vk-music-layout'
const columnAttribute = 'data-vk-music-column'
const sidebarAttribute = 'data-vk-music-sidebar'

const musicLayoutStyles = `
  :root {
    --vk-music-scrollbar-thumb: #686b72;
    --vk-music-scrollbar-track: #202124;
    scrollbar-color: var(--vk-music-scrollbar-thumb) var(--vk-music-scrollbar-track) !important;
  }

  [${sidebarAttribute}],
  ${socialNav}:not(${header} *, #page_body *, #content *, main *, [role="main"] *, :has(${protectedElements})),
  #fastchat-reforged,
  #chat_onl_wrap,
  ${header} :is(${headerSearch}, ${headerNotice}, ${modernHeaderNotice}),
  ${navItem}:has(:is(.TopSearch__input, #ts_input, #top_search_input, #top_notify_btn)),
  :root[${mainVisibleAttribute}] ${navItem}:has(${vkHeaderPlayer}),
  :root[${mainVisibleAttribute}] ${header} ${vkHeaderPlayer} {
    display: none !important;
  }

  [${shellAttribute}] {
    box-sizing: border-box;
    inline-size: 100% !important;
    min-inline-size: 0 !important;
    max-inline-size: 72rem !important;
    margin-inline: auto !important;
    padding-inline: clamp(12px, 2vi, 24px) !important;
    grid-template-columns: minmax(0, 1fr) !important;
  }

  [${columnAttribute}] {
    box-sizing: border-box;
    float: none !important;
    grid-column: 1 / -1 !important;
    inline-size: 100% !important;
    min-inline-size: 0 !important;
    max-inline-size: none !important;
    margin-inline: 0 !important;
    padding-inline: 0 !important;
  }

  :has(> [${sidebarAttribute}]) > [${columnAttribute}] {
    flex-basis: auto !important;
  }
`

const mainPlayerSelector = '.audio_page_player_wrap, .audio_page_player, .audio_page_player2, [data-testid="AudioPagePlayer"]'
const playerBack = '[class~="vkuiIcon--skip_back_24"]'
const playerNext = '[class~="vkuiIcon--skip_forward_24"]'
const playerSlider = '[role="slider"], input[type="range"]'
const playerActions = '[role="group"]:has([class~="vkuiIcon--thumbs_down_outline_24"])'
const playerStructure = `${mainPlayerSelector}, ${playerBack}, ${playerNext}, ${playerSlider}, ${playerActions}`
const relevantChanges = `${musicBody}, #content, #page_layout, ${nativeSidebar}, ${navLandmarks}, ${header}, ${vkHeaderPlayer}, ${playerStructure}`
const visibleRatio = .75
const maxLayoutDepth = 8

interface DesktopLayout {
  shell: Element
  sidebar: Element
  column: Element[]
}

function findDesktopLayout(): DesktopLayout | undefined {
  const body = document.querySelector(musicBody)
  if (!body || (!body.matches(`${nativeContent}, .audio_page_layout`) &&
    !body.querySelector(`${playerStructure}, .audio_page_layout`))) return
  const outerLayout = body.closest('#page_layout')
  const scope = outerLayout ?? document.body
  if (!scope) return

  const landmarks = Array.from(scope.querySelectorAll(navLandmarks))
  // VK reserves the sidebar slot before it mounts the navigation links.
  const reservedSlot = body.previousElementSibling
  if (body.matches(nativeContent) && body.parentElement?.matches(`#page_layout > ${nativeLayoutBody}`) &&
    reservedSlot?.matches(nativeSidebar)) landmarks.push(reservedSlot)

  let result: DesktopLayout | undefined
  for (const nav of landmarks) {
    const region = nav.closest(mainRegion)
    if (nav.closest(protectedShell) || nav.querySelector(protectedElements) || (region && !region.contains(body))) continue

    let branch = nav
    for (let depth = 0; depth < maxLayoutDepth; depth++) {
      const parent = branch.parentElement
      if (!parent || !scope.contains(parent) || parent.contains(body)) break
      branch = parent
    }
    const split = branch.parentElement
    if (!split?.contains(body) || branch.querySelector(protectedElements) || split === document.body) continue
    const shell = outerLayout ?? split
    const content = body.querySelector('#content > .audio_page_layout') ?? body
    const column: Element[] = []
    let node: Element | null = content
    for (; node && node !== shell && column.length < maxLayoutDepth; node = node.parentElement) {
      column.push(node)
    }
    if (node !== shell) continue
    if (result && result.sidebar !== branch) return
    result = { shell, sidebar: branch, column }
  }
  return result
}

function visiblePlayer(element: HTMLElement): boolean {
  return element.getClientRects().length > 0 && !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
    getComputedStyle(element).visibility === 'visible'
}

function findMainPlayers(banner: HTMLElement): HTMLElement[] {
  const content = document.getElementById('page_body') ?? document.getElementById('content')
  if (!content) return []

  const known = Array.from(content.querySelectorAll<HTMLElement>(mainPlayerSelector))
    .filter(player => !banner.contains(player))

  // VK can mount a second, sticky copy of the main player when the page scrolls.
  const candidates = new Set(known)
  for (const previous of content.querySelectorAll(playerBack)) {
    if (banner.contains(previous) || known.some(player => player.contains(previous)) ||
      previous.closest('li, [role="listitem"]')) continue
    let scope = previous.parentElement
    for (let depth = 0; scope && scope !== content && depth < 9; depth++, scope = scope.parentElement) {
      if (scope.querySelector(playerNext) && scope.querySelector(playerSlider) &&
        scope.querySelector(playerActions)) {
        candidates.add(scope)
        break
      }
    }
  }
  return candidates.size <= 3 ? [...candidates] : known
}

export function installVkMusicLayout(): void {
  const stylesheet = new CSSStyleSheet()
  stylesheet.replaceSync(musicLayoutStyles)
  document.adoptedStyleSheets.push(stylesheet)

  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  let currentHeader: HTMLElement | undefined
  let currentPlayers: HTMLElement[] = []
  let headerHeight = 0
  let visibilityTimer: ReturnType<typeof setTimeout> | undefined
  const playerSize = new ResizeObserver(scheduleVisibility)
  let markedLayout: DesktopLayout | undefined

  function applyLayout(next: DesktopLayout | undefined) {
    if (markedLayout?.shell !== next?.shell) {
      markedLayout?.shell.removeAttribute(shellAttribute)
      next?.shell.setAttribute(shellAttribute, '')
    }
    if (markedLayout?.sidebar !== next?.sidebar) {
      markedLayout?.sidebar.removeAttribute(sidebarAttribute)
      next?.sidebar.setAttribute(sidebarAttribute, '')
    }
    for (const node of markedLayout?.column ?? []) {
      if (!next?.column.includes(node)) node.removeAttribute(columnAttribute)
    }
    for (const node of next?.column ?? []) {
      if (!markedLayout?.column.includes(node)) node.setAttribute(columnAttribute, '')
    }
    markedLayout = next
  }

  function showMainPlayer(visible: boolean) {
    document.documentElement?.toggleAttribute(mainVisibleAttribute, visible)
  }

  function updateVisibility() {
    visibilityTimer = undefined
    showMainPlayer(currentPlayers.some(player => {
      if (!visiblePlayer(player)) return false
      const bounds = player.getBoundingClientRect()
      const vertical = Math.min(bounds.bottom, window.innerHeight) - Math.max(bounds.top, headerHeight)
      const horizontal = Math.min(bounds.right, window.innerWidth) - Math.max(bounds.left, 0)
      return vertical > 0 && horizontal > 0 &&
        vertical * horizontal >= bounds.height * bounds.width * visibleRatio
    }))
  }

  function scheduleVisibility() {
    if (visibilityTimer === undefined && currentPlayers.length && !stylesheet.disabled && !document.hidden) {
      visibilityTimer = setTimeout(updateVisibility, 48)
    }
  }

  function refresh() {
    refreshTimer = undefined
    applyLayout(findDesktopLayout())
    const banner = document.querySelector<HTMLElement>(header) ?? undefined
    const players = banner?.querySelector(vkHeaderPlayer) ? findMainPlayers(banner) : []
    const height = players.length && banner ? Math.min(banner.offsetHeight, window.innerHeight / 3) : 0
    const samePlayers = players.length === currentPlayers.length &&
      players.every((player, index) => player === currentPlayers[index])
    currentPlayers = players
    currentHeader = banner
    headerHeight = height
    if (!samePlayers) {
      playerSize.disconnect()
      for (const player of players) playerSize.observe(player)
    }
    clearTimeout(visibilityTimer)
    updateVisibility()
  }

  function scheduleRefresh() {
    if (refreshTimer === undefined && !stylesheet.disabled && !document.hidden) refreshTimer = setTimeout(refresh, 0)
  }

  const changes = new MutationObserver((records) => {
    const removed = currentPlayers.some(player => !player.isConnected) || (currentHeader && !currentHeader.isConnected) ||
      (markedLayout && (!markedLayout.shell.isConnected || !markedLayout.sidebar.isConnected ||
        markedLayout.column.some(node => !node.isConnected)))
    const changed = records.some(record => {
      const target = record.target
      if (record.type === 'attributes') {
        return target instanceof Element && (target.matches(relevantChanges) || target.closest('[role="navigation"], nav') ||
          target === markedLayout?.sidebar || markedLayout?.column.includes(target))
      }
      if (target instanceof Element && target.closest(socialNav)) return true
      return [...record.addedNodes, ...record.removedNodes].some(node =>
        node instanceof Element && (node.matches(relevantChanges) || node.querySelector(relevantChanges)))
    })
    if (removed || changed) scheduleRefresh()
  })

  function update() {
    // The Navigation API also sees pushState and replaceState in the page's main world.
    stylesheet.disabled = !isVkMusicPage(location.href)
    if (!stylesheet.disabled && !document.hidden) {
      changes.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'id'] })
      scheduleRefresh()
      return
    }

    changes.disconnect()
    playerSize.disconnect()
    clearTimeout(visibilityTimer)
    visibilityTimer = undefined
    currentHeader = undefined
    currentPlayers = []
    headerHeight = 0
    clearTimeout(refreshTimer)
    refreshTimer = undefined
    if (stylesheet.disabled) {
      applyLayout(undefined)
      showMainPlayer(false)
    }
  }

  update()
  window.navigation.addEventListener('currententrychange', update)
  window.addEventListener('pageshow', update)
  window.addEventListener('resize', scheduleRefresh)
  window.addEventListener('scroll', scheduleVisibility, { capture: true, passive: true })
  document.addEventListener('visibilitychange', update)
}
