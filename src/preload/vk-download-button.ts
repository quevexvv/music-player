/// <reference lib="dom" />

import { ipcRenderer } from 'electron'
import { isVkMusicPage } from '../shared/vk-navigation'
import { vkPlayerDownloadChannel } from '../shared/vk-view'
import type { VkSaveResult } from '../shared/vk-view'
import { findCurrentVkTrackPlayer } from './vk-track-player'

type DownloadState = 'ready' | 'saving' | VkSaveResult

const playerRefreshMs = 1_000
const title = 'Скачать текущий трек'
const nativeGraphics = [
  ':is(.vkuiIcon--text_tt_outline_24, [data-icon="text_tt_outline_24"])',
  ':is(.vkuiIcon--music_note_wave_outline_24, [data-icon="music_note_wave_outline_24"])',
  ':is(.vkuiIcon--thumbs_down_outline_24, [data-icon*="dislike" i], [class*="vkuiIcon--dislike" i])',
]
const nativeAction = 'button, [role="button"], [tabindex="0"]'
const itemStyles = ['align-self', 'vertical-align', 'margin-inline-start', 'margin-inline-end', 'margin-block-start', 'margin-block-end'] as const
const messages: Record<DownloadState, string> = {
  ready: '',
  saving: 'Скачиваем трек…',
  saved: 'Трек скачан',
  'saved-without-artwork': 'Трек скачан без обложки',
  'saved-with-incomplete-metadata': 'Трек скачан. Метаданные неполные.',
  canceled: '',
  unavailable: 'Этот трек недоступен для скачивания',
  failed: 'Не удалось скачать трек',
}

const styles = `
  :host {
    --download-icon: var(--vkui--color_icon_secondary, currentColor);
    --download-hover: var(--vkui--color_transparent--hover, color-mix(in srgb, currentColor 10%, transparent));
    --download-active: var(--vkui--color_transparent--active, color-mix(in srgb, currentColor 16%, transparent));
    --download-focus: var(--vkui--color_stroke_accent, currentColor);
    --download-surface: var(--vkui--color_background_modal, Canvas);
    --download-text: var(--vkui--color_text_primary, CanvasText);
    --download-border: var(--vkui--color_separator_primary, color-mix(in srgb, CanvasText 18%, transparent));
    position: relative;
    display: inline-block;
    flex: none;
    box-sizing: border-box;
    inline-size: var(--download-width, 32px);
    block-size: var(--download-height, 32px);
    align-self: var(--download-align-self, center);
    vertical-align: var(--download-vertical-align, middle);
    margin-inline: var(--download-margin-inline-start, 0) var(--download-margin-inline-end, 0);
    margin-block: var(--download-margin-block-start, 0) var(--download-margin-block-end, 0);
  }

  button {
    position: relative;
    display: block;
    inline-size: 100%;
    block-size: 100%;
    padding: 0;
    border: 0;
    border-radius: var(--download-radius, 8px);
    color: var(--download-native-color, var(--download-icon));
    background: transparent;
    cursor: pointer;
  }

  button:hover:not([aria-disabled='true']) { background: var(--download-hover); }
  button:active:not([aria-disabled='true']) { background: var(--download-active); }
  button:focus-visible { outline: 2px solid var(--download-focus); outline-offset: -2px; }
  button[aria-disabled='true'] { opacity: .6; cursor: progress; }

  .icon {
    position: absolute;
    left: var(--download-glyph-x, 50%);
    top: var(--download-glyph-y, 50%);
    translate: -50% -50%;
    inline-size: var(--download-glyph-size, 24px);
    block-size: var(--download-glyph-size, 24px);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.65;
    stroke-linecap: round;
    stroke-linejoin: round;
    pointer-events: none;
  }

  .status:not(:empty) {
    position: absolute;
    inset-block-start: calc(100% + 6px);
    inset-inline-end: 0;
    z-index: 1;
    inline-size: max-content;
    max-inline-size: 13rem;
    padding: 6px 9px;
    border: 1px solid var(--download-border);
    border-radius: 8px;
    background: var(--download-surface);
    color: var(--download-text);
    font: inherit;
    font-size: .8125rem;
    line-height: 1.35;
    pointer-events: none;
  }

  .status[data-above]:not(:empty) { inset-block: auto calc(100% + 6px); }
  .status[data-align-start]:not(:empty) { inset-inline: 0 auto; }
`

function nativeSlot(group: HTMLElement): { item: HTMLElement; graphic: Element } | undefined {
  for (const selector of nativeGraphics) {
    for (const graphic of group.querySelectorAll(selector)) {
      const control = graphic.closest<HTMLElement>(nativeAction)
      if (!control || control === group || !group.contains(control) || !graphic.getClientRects().length) continue

      // Match the neighboring item's wrapper without entering a wrapper shared by multiple actions.
      let item = control
      for (let depth = 0; depth < 3; depth++) {
        const parent = item.parentElement
        if (!parent || parent === group || parent.matches(nativeAction) || parent.querySelectorAll(nativeAction).length !== 1) break
        item = parent
      }
      return { item, graphic }
    }
  }
}

export function installVkDownloadButton(onPlayerChange?: (player: HTMLElement | undefined) => void): void {
  const host = document.createElement('span')
  const shadow = host.attachShadow({ mode: 'open' })
  const stylesheet = new CSSStyleSheet()
  stylesheet.replaceSync(styles)
  shadow.adoptedStyleSheets = [stylesheet]

  const button = document.createElement('button')
  button.type = 'button'
  button.title = title
  button.setAttribute('aria-label', title)

  const svgNamespace = 'http://www.w3.org/2000/svg'
  const icon = document.createElementNS(svgNamespace, 'svg')
  icon.classList.add('icon')
  icon.setAttribute('viewBox', '0 0 24 24')
  icon.setAttribute('aria-hidden', 'true')
  icon.setAttribute('focusable', 'false')
  const outline = document.createElementNS(svgNamespace, 'path')
  outline.setAttribute('d', 'M12 4.5v9.25m-3.75-3.75 3.75 3.75 3.75-3.75M4.5 14.5v3.75a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5V14.5')
  icon.append(outline)
  button.append(icon)

  const status = document.createElement('span')
  status.className = 'status'
  status.setAttribute('role', 'status')
  shadow.append(button, status)

  let state: DownloadState = 'ready'
  let clearStatus: ReturnType<typeof setTimeout> | undefined
  let refreshTimer: ReturnType<typeof setInterval> | undefined
  let observedPlayer: HTMLElement | undefined
  let observedSlot: ReturnType<typeof nativeSlot>
  let fitTimer: ReturnType<typeof setTimeout> | undefined
  const slotSize = new ResizeObserver(scheduleFit)
  const slotAppearance = new MutationObserver(scheduleFit)

  function scheduleFit() {
    if (fitTimer !== undefined || document.hidden || !observedSlot) return
    // An occluded Electron view can defer animation frames even while the document is visible.
    fitTimer = setTimeout(() => {
      fitTimer = undefined
      if (!document.hidden && observedSlot?.item.isConnected && observedSlot.graphic.isConnected) {
        fitNativeSlot(observedSlot)
      }
    }, 0)
  }

  function observeSlot(slot: ReturnType<typeof nativeSlot>) {
    if (slot?.item === observedSlot?.item && slot?.graphic === observedSlot?.graphic) return
    clearTimeout(fitTimer)
    fitTimer = undefined
    slotSize.disconnect()
    slotAppearance.disconnect()
    observedSlot = slot
    fitNativeSlot(slot)
    if (!slot) return

    slotSize.observe(slot.item)
    slotSize.observe(slot.graphic)
    const reference = slot.graphic.closest(nativeAction)
    const attributeFilter = ['class', 'style', 'data-theme', 'data-scheme']
    for (const target of new Set([slot.item, slot.graphic, reference, document.body, document.documentElement])) {
      if (target) slotAppearance.observe(target, { attributes: true, attributeFilter })
    }
  }

  function publishPlayer(player: HTMLElement | undefined) {
    if (player === observedPlayer) return
    observedPlayer = player
    onPlayerChange?.(player)
  }

  function fitNativeSlot(slot: ReturnType<typeof nativeSlot>) {
    const item = slot?.item
    const itemBounds = item?.getBoundingClientRect()
    const glyph = slot?.graphic.getBoundingClientRect()
    const style = item ? getComputedStyle(item) : undefined
    const reference = slot?.graphic.closest(nativeAction)
    const controlStyle = reference ? getComputedStyle(reference) : undefined
    const nativeColor = slot ? getComputedStyle(slot.graphic).color : ''

    function setStyle(key: string, value?: string) {
      const property = `--download-${key}`
      if (!value) host.style.removeProperty(property)
      else if (host.style.getPropertyValue(property) !== value) host.style.setProperty(property, value)
    }

    const width = item?.offsetWidth ?? 0
    const height = item?.offsetHeight ?? 0
    const sized = width >= 16 && width <= 64 && height >= 16 && height <= 64 && itemBounds && glyph
    setStyle('width', sized ? `${width}px` : undefined)
    setStyle('height', sized ? `${height}px` : undefined)
    setStyle('native-color', nativeColor)
    setStyle('radius', controlStyle?.borderRadius)
    for (const property of itemStyles) setStyle(property, style?.getPropertyValue(property))

    if (!sized || !itemBounds.width || !itemBounds.height || !glyph.width || !glyph.height) {
      setStyle('glyph-x')
      setStyle('glyph-y')
      setStyle('glyph-size')
      return
    }

    const x = (glyph.left - itemBounds.left + glyph.width / 2) / itemBounds.width
    const y = (glyph.top - itemBounds.top + glyph.height / 2) / itemBounds.height
    const glyphSize = Math.min(24, width * glyph.width / itemBounds.width, height * glyph.height / itemBounds.height)
    setStyle('glyph-x', x >= 0 && x <= 1 ? `${x * 100}%` : undefined)
    setStyle('glyph-y', y >= 0 && y <= 1 ? `${y * 100}%` : undefined)
    setStyle('glyph-size', glyphSize >= 16 ? `${glyphSize}px` : undefined)
  }

  function showState(next: DownloadState) {
    clearTimeout(clearStatus)
    state = next
    host.setAttribute('data-vk-player-download', next)
    button.setAttribute('aria-disabled', String(next === 'saving'))
    if (messages[next]) {
      const bounds = button.getBoundingClientRect()
      status.toggleAttribute('data-above', bounds.bottom > window.innerHeight / 2)
      status.toggleAttribute('data-align-start', bounds.right < window.innerWidth / 2)
    }
    status.textContent = messages[next]
    if (next !== 'ready' && next !== 'saving') clearStatus = setTimeout(() => showState('ready'), 5000)
  }

  const currentTrackPlayer = () => isVkMusicPage(location.href) ? findCurrentVkTrackPlayer(document) : undefined
  button.addEventListener('click', (event) => {
    if (!event.isTrusted) return
    event.stopPropagation()
    if (state === 'saving' || !currentTrackPlayer()?.group.contains(host)) return
    showState('saving')
    void (ipcRenderer.invoke(vkPlayerDownloadChannel) as Promise<VkSaveResult>)
      .then(showState, () => showState('failed'))
  })

  function refresh() {
    if (document.hidden) return
    const trackPlayer = currentTrackPlayer()
    publishPlayer(trackPlayer?.player)
    if (!trackPlayer) {
      observeSlot(undefined)
      host.remove()
      return
    }
    const { group } = trackPlayer
    const slot = nativeSlot(group)
    observeSlot(slot)
    if (slot) {
      if (slot.item.nextElementSibling !== host) slot.item.after(host)
    } else if (host.parentElement !== group) group.append(host)
  }

  function updateObservation() {
    const onMusicPage = isVkMusicPage(location.href)
    if (onMusicPage && !document.hidden) {
      if (refreshTimer !== undefined) return
      refresh()
      refreshTimer = setInterval(refresh, playerRefreshMs)
      return
    }
    clearInterval(refreshTimer)
    refreshTimer = undefined
    observeSlot(undefined)
    if (!onMusicPage) {
      publishPlayer(undefined)
      host.remove()
    }
  }

  showState('ready')
  // Media Session metadata changes do not emit an event. VK can also replace the player without navigating.
  updateObservation()
  document.addEventListener('visibilitychange', updateObservation)
  document.addEventListener('DOMContentLoaded', refresh, { once: true })
  window.navigation.addEventListener('currententrychange', updateObservation)
  window.addEventListener('resize', scheduleFit)
}
