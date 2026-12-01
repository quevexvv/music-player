/// <reference lib="dom" />

import { contextBridge } from 'electron'

export const vkHeaderPlayer = ':is(#top_audio, #top_audio_player, .top_audio_player, [data-testid="TopAudioPlayer"], #page_header > li[class*="TopNavigation__player--"]:has(#top_audio_layer_place))'
const nativeAddSelector = '.audio_page_player__add, .top_audio_player_add, [data-testid="AudioPlayer_AddToMyMusic"]'
const actionSelector = `button, [role="button"], [tabindex="0"], ${nativeAddSelector}`
const dislikeSelector = '[data-icon*="dislike" i], [class*="vkuiIcon--dislike" i], [class~="vkuiIcon--thumbs_down_outline_24"]'
const trackGroupIcons = `[role="group"] :is(${dislikeSelector})`
const queueSelector = '.audio_row, [role="listitem"], [role="list"], li, ol, ul'
const playerBoundary = 'body, html, main, nav, [role="main"], [role="navigation"]'
const sliderSelector = '[role="slider"], input[type="range"]'
const trackTextSelector = 'a, span, div, p, strong, small, h1, h2, h3, h4, h5, h6, [title], [data-title], [aria-label]'
interface TrackName { title: string; artist: string }
interface TrackPlayer { group: HTMLElement; player: HTMLElement }

function normalized(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('ru')
}

function currentTrack(): TrackName | undefined {
  const metadata = contextBridge.executeInMainWorld({ func: () => {
    const track = navigator.mediaSession?.metadata
    if (track && track.title.length <= 512 && track.artist.length <= 512) {
      return { title: track.title, artist: track.artist }
    }
  } }) as TrackName | undefined
  if (!metadata) return
  const title = normalized(metadata.title)
  const artist = normalized(metadata.artist)
  if (title && artist) return { title, artist }
}

function visible(element: HTMLElement): boolean {
  const visibility = element.ownerDocument.defaultView?.getComputedStyle(element).visibility
  return element.getClientRects().length > 0 && !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
    visibility !== 'hidden' && visibility !== 'collapse'
}

function showsTrack(player: HTMLElement, track: TrackName): boolean {
  const shown = new Set<string>()
  let inspected = 0
  for (const node of player.querySelectorAll(trackTextSelector)) {
    if (!(node instanceof HTMLElement) || node.closest(queueSelector) || node.querySelector(queueSelector) || !visible(node)) continue
    const text = node.innerText
    if (!text || text.length > 1024) continue
    if (++inspected > 128) break
    const caption = normalized(text)
    shown.add(caption)

    const prefix = /^(\S.*?)\s*(?:…|\.{3})$/.exec(caption)?.[1]
    if (!prefix) continue
    for (const attribute of ['title', 'data-title', 'aria-label']) {
      const full = node.getAttribute(attribute)
      if (!full || full.length > 1024) continue
      const value = normalized(full)
      if (value.startsWith(prefix)) shown.add(value)
    }
  }
  // Rendered artist links can introduce whitespace before the comma between names.
  const artist = track.artist.replace(/\s*,\s*/g, ',')
  if (shown.has(track.title) && [...shown].some(caption => caption.replace(/\s*,\s*/g, ',') === artist)) return true
  return [' — ', ' – ', ' - '].some(separator =>
    shown.has(track.artist + separator + track.title) || shown.has(track.title + separator + track.artist))
}

function currentTrackGroups(track: TrackName, icons: Iterable<Element>): Map<HTMLElement, HTMLElement> {
  const groups = new Map<HTMLElement, HTMLElement>()
  for (const icon of icons) {
    const control = icon.closest(actionSelector)
    const group = control?.closest<HTMLElement>('[role="group"]')
    if (!group || groups.has(group) || !visible(group) || group.closest(queueSelector)) continue

    // VK's compact player wraps the action group separately from the track text and seek bar.
    let scope = group.parentElement
    for (let depth = 0; scope && depth < 5; depth++, scope = scope.parentElement) {
      if (scope.matches(playerBoundary) || scope.querySelectorAll(actionSelector).length > 32) break
      if (scope.querySelector(sliderSelector) && showsTrack(scope, track)) {
        groups.set(group, scope)
        break
      }
    }
  }
  return groups
}

export function findCurrentVkTrackPlayer(page: Document): TrackPlayer | undefined {
  // VK can replace its Media Session during navigation or while changing tracks.
  try {
    const icons = page.querySelectorAll(trackGroupIcons)
    if (!icons.length) return
    const track = currentTrack()
    if (!track) return
    const players = Array.from(currentTrackGroups(track, icons), ([group, player]) => ({ group, player }))
    if (players.some(({ group }) => group.closest('button, [role="button"], a[href]'))) return
    if (players.length === 1) return players[0]
    if (players.length !== 2) return

    const compact = players.find(({ group }) =>
      group.closest(vkHeaderPlayer)?.closest('#page_header_cont, #top_nav'))
    if (!compact && players.every(({ group }) => group.closest('#page_body #spa_layout_content'))) {
      // VK renders its sticky player in a fixed sibling of the normal page content.
      const pinned = players.filter(({ group }) => {
        const wrapper = group.closest('#spa_layout_content > div')
        return wrapper && getComputedStyle(wrapper).position === 'fixed'
      })
      if (pinned.length === 1) {
        const bounds = pinned[0].group.getBoundingClientRect()
        return bounds.bottom > 0 && bounds.top < window.innerHeight
          ? pinned[0]
          : players.find(player => player !== pinned[0])
      }
    }
    const main = players.find(({ group }) => group.closest('#page_body, #content > .audio_page_layout'))
    if (!compact || !main || compact === main) return

    // Both native layouts can report the same track when the large player scrolls away.
    const bounds = main.group.getBoundingClientRect()
    const center = bounds.top + bounds.height / 2
    const headerBottom = compact.group.closest('#page_header_cont, #top_nav')?.getBoundingClientRect().bottom ?? 0
    return center >= Math.max(0, headerBottom) && center < window.innerHeight ? main : compact
  } catch {
    return
  }
}
