/// <reference lib="dom" />

import { isVkMusicPage } from '../shared/vk-navigation'

const musicBody = '#page_body, #content > .audio_page_layout'
const knownPlayer = '.audio_page_player_wrap, .audio_page_player, .audio_page_player2, [data-testid="AudioPagePlayer"]'
const optionalActions = '.vkuiIcon--broadcast_24, .vkuiIcon--share_outline_24, [data-icon="broadcast_24"], [data-icon="share_outline_24"]'
const actionControl = 'button, a[href], [role="button"]'
const trackList = '.audio_row, [data-testid="AudioRow"], [role="listitem"]'
const playerMarker = 'data-vk-primary-music-player'
const sectionMarker = 'data-vk-music-secondary'
const tabMarker = 'data-vk-music-hidden-tab'
const headings = 'h2, h3, h4, [role="heading"], [data-testid^="AudioCatalog_BlockHeader"], .audio_catalog_block__title, [class*="CatalogBlock"][class*="title"]'
const sections = 'section, [role="region"], .audio_catalog_block, .CatalogBlock, [class*="AudioCatalogBlock__root"], [data-testid="AudioCatalog_Block"]'
const shelfCard = '.vkuiGroup, [class*="vkuiGroup__modeCard"]'
const shelfItems = '[role="list"], [class*="HorizontalScroll" i], [class*="Carousel" i], [class*="CatalogSlider" i]'
const tabControls = '[role="tab"], [role="tablist"] a[href]'
const selectedTabs = '[role="tab"][aria-selected="true"], [role="tab"][aria-current="page"], [role="tablist"] [aria-current="page"], [role="tab"][data-state="active"]'
const navigationChanges = `${musicBody}, ${tabControls}, [role="tablist"]`
const shelfChanges = `${headings}, ${sections}, ${shelfCard}, ${shelfItems}`
const primaryTabLabels = new Set(['главная', 'моя музыка', 'обзор'])
const hiddenTabLabels = new Set(['радио', 'обновления'])
const secondarySections = new Set(['слушайте друг друга', 'собрано редакцией', 'микс по артистам'])
const exclusiveBadge = 'только в vk музыке'
const shelfCaptionPattern = new RegExp([...secondarySections, exclusiveBadge].map(text => text.replaceAll(' ', '\\s+')).join('|'), 'i')
const musicCaptions = new Set([...secondarySections, exclusiveBadge, 'мои треки', 'лучшее для вас', 'для вас',
  'собрано алгоритмами', 'жанры', 'настроения и занятия', 'слушать vk микс'])

const musicContentStyles = `
  [${sectionMarker}],
  [${tabMarker}],
  :is(${musicBody}) :is(${knownPlayer}, [${playerMarker}])
    :is(${actionControl}):has(:is(${optionalActions})):not(:is(${trackList}) *) {
    display: none !important;
  }
`

function label(node: Node): string {
  return (node.textContent ?? '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('ru')
}

function tabLabel(tab: Element): string {
  const name = tab.getAttribute('aria-label')?.trim().toLocaleLowerCase('ru')
  return name && (primaryTabLabels.has(name) || hiddenTabLabels.has(name)) ? name : label(tab)
}

function findMusicTabs(body: Element): Map<Element, string> {
  const tabs = new Map(Array.from(body.querySelectorAll(tabControls), tab => [tab, tabLabel(tab)] as const)
    .filter(([tab, title]) => !tab.closest(trackList) && (primaryTabLabels.has(title) || hiddenTabLabels.has(title))))
  const cues = [...tabs].filter(([, title]) => primaryTabLabels.has(title))
  for (const [tab] of cues) {
    const tablist = tab.closest('[role="tablist"]')
    let container = tablist ?? tab.parentElement
    for (let depth = 0; container && container !== body && depth < 4; depth++, container = container.parentElement) {
      const peers = [...tabs].filter(([peer]) => container?.contains(peer) && (!tablist || peer.closest('[role="tablist"]') === tablist))
      if (new Set(peers.map(([, title]) => title).filter(title => primaryTabLabels.has(title))).size >= 2) {
        return new Map(peers)
      }
      if (tablist) break
    }
  }
  return new Map()
}

function hasRecommendationShelves(tab: string | undefined, url: URL): boolean {
  const section = url.searchParams.get('section')
  if (section === 'search' || section === 'playlists' || url.searchParams.has('q') || url.searchParams.has('search')) return false
  // VK uses different account-route sections for its initial and subsequent tab visits.
  if (tab) return tab === 'обзор' || (tab === 'главная' && section !== 'all')
  return section === 'home' || (!section && url.pathname === '/audio')
}

function headingTitle(heading: Element): string {
  const title = label(heading)
  const withoutAction = title.replace(/\s*показать все$/, '')
  const hasShowAll = withoutAction !== title && Array.from(heading.querySelectorAll(actionControl))
    .some(control => label(control) === 'показать все')
  return hasShowAll && musicCaptions.has(withoutAction) ? withoutAction : title
}

function findCaptions(body: Element): Map<Element, string> {
  const captions = new Map<Element, string>()
  for (const heading of body.querySelectorAll(headings)) {
    if (!heading.closest(trackList)) captions.set(heading, headingTitle(heading))
  }

  // Some VK catalog cards render their captions as plain divs or spans.
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if ((node.nodeValue?.length ?? 0) > 100) continue
    const title = label(node)
    if (!musicCaptions.has(title)) continue
    const parent = node.parentElement
    if (parent?.matches('div, span, p, strong') &&
      !parent.closest(`${trackList}, ${shelfItems}, button, a[href]`) && label(parent) === title) {
      captions.set(parent, title)
    }
  }
  return captions
}

function containsItems(element: Element): boolean {
  return element.matches(shelfItems) || element.querySelector(shelfItems) !== null
}

function findShelf(body: Element, caption: Element, title: string, captions: Map<Element, string>): Element | undefined {
  const isCompanion = (other: string) => title === 'слушайте друг друга' && other === exclusiveBadge
  const nativeSection = caption.parentElement
  if (nativeSection?.matches('section') && caption.matches(headings) && nativeSection !== body) {
    // The native catalog uses sibling headings for the title and optional VK Music badge.
    const siblings = Array.from(nativeSection.children).filter(child => child !== caption)
    if (siblings.some(child => !child.matches(headings)) &&
      siblings.every(child => !child.matches(headings) || isCompanion(headingTitle(child)))) return nativeSection
    return
  }

  let branch = caption
  let fallback: Element | undefined
  for (let depth = 0; depth < 12; depth++) {
    const parent = branch.parentElement
    if (!parent || parent === body || parent.matches(trackList)) break
    const neighbours = Array.from(captions).filter(([heading]) =>
      parent.contains(heading) && !heading.contains(caption) && !caption.contains(heading))
    if (neighbours.some(([, other]) => !isCompanion(other))) break

    // A plain caption needs its own adjacent card list before an anonymous wrapper can be hidden.
    const siblings = Array.from(parent.children).filter(child => child !== branch)
    if (fallback && siblings.some(child => (label(child) || containsItems(child)) &&
      !neighbours.some(([badge]) => child.contains(badge)))) break
    if (!fallback && siblings.some(containsItems)) fallback = parent
    if (fallback && neighbours.some(([badge]) => !fallback?.contains(badge))) fallback = parent
    if ((parent.matches(sections) && (caption.matches(headings) || fallback)) ||
      (parent.matches(shelfCard) && fallback)) return parent
    branch = parent
  }
  return fallback
}

function findSecondarySections(body: Element): Set<Element> {
  const captions = findCaptions(body)
  const result = new Set<Element>()
  for (const [caption, title] of captions) {
    if (!secondarySections.has(title)) continue
    const section = findShelf(body, caption, title, captions)
    if (section) result.add(section)
  }
  return result
}

function mayChangeNavigation(records: MutationRecord[]): boolean {
  return records.some(record => {
    const target = record.target instanceof Element ? record.target : record.target.parentElement
    const inMusic = target?.closest(musicBody)
    if (inMusic && target?.closest(tabControls)) return true
    if (record.type !== 'childList') return false
    const selectors = inMusic ? navigationChanges : musicBody
    return [...record.addedNodes, ...record.removedNodes].some(node =>
      node instanceof Element && (node.matches(selectors) || node.querySelector(selectors)))
  })
}

function mayChangeSections(records: MutationRecord[]): boolean {
  return records.some(record => {
    if (record.type === 'attributes') return false
    const target = record.target instanceof Element ? record.target : record.target.parentElement
    if (!target?.closest(musicBody) || target.closest(trackList)) return false
    if (target.closest(`${headings}, [${sectionMarker}]`) || (record.type === 'characterData' &&
      (record.target.nodeValue?.length ?? 0) <= 100 && musicCaptions.has(label(record.target)))) return true
    return [...record.addedNodes, ...record.removedNodes].some(node => (node instanceof Element &&
      (node.matches(shelfChanges) || node.querySelector(shelfChanges))) ||
      shelfCaptionPattern.test(node.textContent ?? ''))
  })
}

function updateMarks(previous: Set<Element>, next: Set<Element>, attribute: string): void {
  for (const element of previous) if (!next.has(element)) element.removeAttribute(attribute)
  for (const element of next) if (!previous.has(element)) element.setAttribute(attribute, '')
}

export function installVkMusicContent(): (player: HTMLElement | undefined) => void {
  const stylesheet = new CSSStyleSheet()
  stylesheet.replaceSync(musicContentStyles)
  document.adoptedStyleSheets.push(stylesheet)

  let markedPlayer: HTMLElement | undefined
  let markedSections = new Set<Element>()
  let markedTabs = new Set<Element>()
  let observedBody: HTMLElement | null = null
  let observedUrl: string | undefined
  let watchShelves = false
  let navigationDirty = false
  let pending: ReturnType<typeof setTimeout> | undefined
  const observer = new MutationObserver(records => {
    navigationDirty ||= mayChangeNavigation(records)
    if (pending === undefined && (navigationDirty || (watchShelves && mayChangeSections(records)))) {
      pending = setTimeout(refresh, 80)
    }
  })

  function observe(body: HTMLElement | null, shelves: boolean) {
    if (body === observedBody && shelves === watchShelves) return
    observer.disconnect()
    observedBody = body
    watchShelves = shelves
    if (body) observer.observe(body, {
      childList: true, subtree: true, characterData: shelves, attributes: true,
      attributeFilter: ['aria-current', 'aria-selected', 'data-state', 'aria-label'],
    })
  }

  function refresh() {
    pending = undefined
    const url = new URL(location.href)
    const active = isVkMusicPage(url.href)
    const body = active ? document.querySelector(musicBody) : null
    if (navigationDirty) {
      navigationDirty = false
      const tabs = body ? findMusicTabs(body) : new Map<Element, string>()
      const activeTab = [...tabs].find(([tab]) => tab.matches(selectedTabs))?.[0] ?? body?.querySelector(selectedTabs)
      const selected = activeTab ? tabLabel(activeTab) : undefined
      const next = new Set([...tabs].filter(([, title]) => hiddenTabLabels.has(title)).map(([tab]) => tab))
      updateMarks(markedTabs, next, tabMarker)
      markedTabs = next
      observe(active ? document.body : null, Boolean(body && hasRecommendationShelves(selected, url)))
    }
    const next = body && watchShelves ? findSecondarySections(body) : new Set<Element>()
    updateMarks(markedSections, next, sectionMarker)
    markedSections = next
  }

  function setPlayer(player: HTMLElement | undefined) {
    const body = player?.closest(musicBody)
    if (player && body) {
      // VK can wrap the volume and the right-hand actions separately from the seek bar.
      let scope = player
      for (let parent = scope.parentElement, depth = 0; parent && parent !== body && depth < 3;
        parent = parent.parentElement, depth++) {
        if (parent.querySelector(trackList) || parent.querySelector(headings)) break
        if (parent.querySelector(optionalActions) && parent.querySelector('.vkuiIcon--volume_outline_20, [data-icon="volume_outline_20"]')) {
          scope = parent
          break
        }
      }
      player = scope
    } else {
      player = undefined
    }
    if (markedPlayer === player) return
    markedPlayer?.removeAttribute(playerMarker)
    markedPlayer = player
    markedPlayer?.setAttribute(playerMarker, '')
  }

  function onRouteChange() {
    const url = location.href
    const active = isVkMusicPage(url)
    const body = active && !document.hidden ? document.body : null
    if (url === observedUrl && body === observedBody) return
    observedUrl = url
    stylesheet.disabled = !active
    if (!active) setPlayer(undefined)
    clearTimeout(pending)
    pending = undefined
    if (active && document.hidden) {
      observe(null, false)
      return
    }
    navigationDirty = true
    refresh()
  }

  onRouteChange()
  document.addEventListener('DOMContentLoaded', onRouteChange, { once: true })
  window.navigation.addEventListener('currententrychange', onRouteChange)
  window.addEventListener('pageshow', onRouteChange)
  document.addEventListener('visibilitychange', onRouteChange)
  return setPlayer
}
