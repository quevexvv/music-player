/// <reference lib="dom" />

import { contextBridge } from 'electron'
import type { VkAddTrackFailure, VkAddTrackResult, VkTrackMembership } from '../shared/vk-view'

const playerSelector = '.audio_page_player, .audio_page_player2, .top_audio_player, [data-testid="AudioPagePlayer"], [data-testid="TopAudioPlayer"]'
const playerCandidates = '[class*="player" i], [id*="player" i], [data-testid*="player" i]'
const nativeAddSelector = '.audio_page_player__add, .top_audio_player_add, [data-testid="AudioPlayer_AddToMyMusic"]'
const actionSelector = `button, [role="button"], [tabindex="0"], ${nativeAddSelector}`
const plusSelector = '[data-icon="add_24" i], [data-icon="add_24_outline" i], [class~="vkuiIcon--add_24"], [class~="vkuiIcon--add_outline_24"]'
const dislikeSelector = '[data-icon*="dislike" i], [class*="vkuiIcon--dislike" i], [class~="vkuiIcon--thumbs_down_outline_24"]'
const checkedSelector = '[data-icon="done_24" i], [data-icon="done_outline_24" i], [class~="vkuiIcon--done_24"], [class~="vkuiIcon--done_outline_24"], .audio_page_player__add--added'
const queueSelector = '.audio_row, [role="listitem"], [role="list"], li, ol, ul'
const playerBoundary = 'body, html, main, nav, [role="main"], [role="navigation"]'
const sliderSelector = '[role="slider"], input[type="range"]'
const trackTextSelector = 'a, span, div, p, strong, small, h1, h2, h3, h4, h5, h6, [title], [data-title], [aria-label]'
const addLabels = new Set([
  'добавить в мою музыку', 'добавить трек в мою музыку', 'добавить в мои аудиозаписи', 'добавить в аудиозаписи',
  'добавить в мои треки', 'добавить в музыку', 'add to my music',
])
const addedLabels = new Set([
  'убрать из моей музыки', 'удалить из моей музыки', 'удалить трек из моей музыки', 'убрать трек из моей музыки',
  'удалить из моих аудиозаписей', 'убрать из моих аудиозаписей', 'удалить из аудиозаписей',
  'удалить из моих треков', 'убрать из моих треков', 'удалить из музыки', 'убрать из музыки',
  'добавлено в мою музыку', 'remove from my music', 'added to my music',
])

interface TrackName { title: string; artist: string }
interface TrackAction { button: HTMLElement; added: boolean }

// A repeat click could reverse a change VK has not yet acknowledged.
const unconfirmedTracks = new Map<string, boolean>()
let currentReference: { track: TrackName; key: string } | undefined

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

function sameTrack(current: TrackName | undefined, previous: TrackName): boolean {
  return current?.title === previous.title && current.artist === previous.artist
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

function showsPlayerTrack(player: HTMLElement, track: TrackName): boolean {
  let scope: HTMLElement | null = player
  for (let depth = 0; scope && depth < 3; depth++, scope = scope.parentElement) {
    if (scope.matches(playerBoundary) || scope.closest(queueSelector)) break
    if (scope !== player && Array.from(scope.querySelectorAll<HTMLElement>(playerSelector))
      .some(other => !other.contains(player) && !player.contains(other) && visible(other))) break
    if (showsTrack(scope, track)) return true
  }
  return false
}

function actionLabels(button: HTMLElement): string[] {
  const document = button.ownerDocument
  const labelledBy = button.getAttribute('aria-labelledby')?.split(/\s+/)
    .map(id => document.getElementById(id)?.textContent ?? '').join(' ')
  return [button.getAttribute('aria-label'), labelledBy, button.getAttribute('title'), button.getAttribute('data-title')]
    .map(label => normalized((label ?? '').replace(/[«»“”„"]/g, '')))
}

function isNearDislike(button: HTMLElement, player: HTMLElement): boolean {
  let item: HTMLElement | null = button
  for (let depth = 0; item && item !== player && depth < 4; depth++, item = item.parentElement) {
    const adjacent = item.nextElementSibling
    if (adjacent instanceof HTMLElement && !adjacent.closest(queueSelector)) {
      const controls = adjacent.matches(actionSelector) ? [adjacent]
        : Array.from(adjacent.querySelectorAll<HTMLElement>(actionSelector)).filter(visible)
      if (controls.length === 1) {
        const [control] = controls
        if (visible(control) && (control.matches(dislikeSelector) || control.querySelector(dislikeSelector) ||
          actionLabels(control).includes('не нравится'))) return true
      }
    }

    // Only climb through wrappers dedicated to this control.
    if (item.parentElement?.matches(actionSelector) ||
      item.parentElement?.querySelectorAll(actionSelector).length !== 1) return false
  }
  return false
}

function currentTrackGroups(page: Document, track: TrackName): Set<HTMLElement> {
  const groups = new Set<HTMLElement>()
  for (const icon of page.querySelectorAll(dislikeSelector)) {
    const control = icon.closest(actionSelector)
    const group = control?.closest<HTMLElement>('[role="group"]')
    if (!group || groups.has(group) || !visible(group) || group.closest(queueSelector)) continue

    // VK's compact player wraps the action group separately from the track text and seek bar.
    let scope = group.parentElement
    for (let depth = 0; scope && depth < 5; depth++, scope = scope.parentElement) {
      if (scope.matches(playerBoundary) || scope.querySelectorAll(actionSelector).length > 32) break
      if (scope.querySelector(sliderSelector) && showsTrack(scope, track)) {
        groups.add(group)
        break
      }
    }
  }
  return groups
}

function trackAction(page: Document, track: TrackName): TrackAction | VkAddTrackFailure {
  const matches = new Map<HTMLElement, boolean>()
  let visiblePlayer = false
  let matchingPlayer = false
  const knownPlayers = Array.from(page.querySelectorAll<HTMLElement>(playerSelector))
  const otherPlayers = Array.from(page.querySelectorAll<HTMLElement>(playerCandidates)).slice(0, 96)
  const groups = currentTrackGroups(page, track)
  for (const player of new Set([...groups, ...knownPlayers, ...otherPlayers])) {
    if (!visible(player)) continue
    visiblePlayer = true
    if (!groups.has(player) && !showsPlayerTrack(player, track)) continue
    matchingPlayer = true
    // The now-playing controls may share a wrapper with a queue.
    const candidates = Array.from(player.querySelectorAll<HTMLElement>(actionSelector))
      .filter(button => !button.closest(queueSelector) && visible(button))
    if (candidates.length > 32) continue
    for (const button of candidates) {
      const labels = actionLabels(button)
      const native = button.matches(nativeAddSelector)
      const hasPlus = button.matches(plusSelector) || Boolean(button.querySelector(plusSelector))
      const hasCheck = button.matches(checkedSelector) || Boolean(button.querySelector(checkedSelector))
      const namedAdd = labels.some(label => addLabels.has(label))
      const genericAdd = labels.some(label => label === 'добавить' || label === 'добавить себе' || label === 'добавить аудиозапись') &&
        (native || hasPlus)
      const unnamedAdd = labels.every(label => !label) &&
        (hasPlus || hasCheck) && (native || isNearDislike(button, player))
      const checked = hasCheck || button.getAttribute('aria-pressed') === 'true'
      if (labels.some(label => addedLabels.has(label)) || (checked && (native || namedAdd || genericAdd || unnamedAdd))) {
        matches.set(button, true)
      } else if ((namedAdd || genericAdd || unnamedAdd) && !checked && enabled(button)) {
        matches.set(button, false)
      }
    }
  }
  if (matches.size > 1) return 'ambiguous'
  for (const [button, added] of matches) return { button, added }
  if (!visiblePlayer) return 'no-player'
  return matchingPlayer ? 'no-add-control' : 'track-mismatch'
}

function enabled(button: HTMLElement): boolean {
  return typeof button.click === 'function' && !button.matches(':disabled') &&
    !button.closest('[aria-disabled="true"], [aria-busy="true"]')
}

export function readCurrentVkTrackMembership(page: Document): VkTrackMembership | undefined {
  const track = currentTrack()
  if (!track) {
    currentReference = undefined
    return
  }
  if (!currentReference || !sameTrack(track, currentReference.track)) {
    currentReference = { track, key: crypto.randomUUID() }
  }
  const action = trackAction(page, track)
  if (typeof action === 'string') return
  return { added: action.added, trackKey: currentReference.key }
}

export async function changeCurrentVkTrack(
  page: Document, deadline: number, trackKey?: string,
): Promise<VkAddTrackResult | { result: 'unavailable'; failure: VkAddTrackFailure }> {
  const track = currentTrack()
  if (Date.now() >= deadline) return 'unavailable'
  if (!track) return { result: 'unavailable', failure: 'no-current-track' }
  if (trackKey && (!currentReference || trackKey !== currentReference.key || !sameTrack(track, currentReference.track))) {
    return 'unavailable'
  }
  const key = JSON.stringify([track.title, track.artist])
  const action = trackAction(page, track)
  if (typeof action === 'string') return { result: 'unavailable', failure: action }
  if (unconfirmedTracks.get(key) === action.added) unconfirmedTracks.delete(key)
  const adding = trackKey === undefined
  if (action.added === adding) return adding ? 'already-added' : 'unavailable'
  if (!action.button.isConnected || !enabled(action.button) || !sameTrack(currentTrack(), track)) return 'unavailable'
  if (unconfirmedTracks.has(key)) return 'unconfirmed'
  if (unconfirmedTracks.size >= 32) return 'unavailable'
  const wait = deadline - Date.now() - 100
  if (wait <= 0) return 'unavailable'

  unconfirmedTracks.set(key, adding)
  return new Promise(resolve => {
    const finish = (result: VkAddTrackResult) => {
      observer.disconnect()
      clearTimeout(timer)
      if (result === 'added' || result === 'removed') unconfirmedTracks.delete(key)
      resolve(result)
    }
    const check = () => {
      if (!sameTrack(currentTrack(), track)) {
        finish('unconfirmed')
        return
      }
      const current = trackAction(page, track)
      if (typeof current !== 'string' && current.added === adding) finish(adding ? 'added' : 'removed')
    }
    const observer = new MutationObserver(check)
    observer.observe(page.body, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['aria-label', 'aria-labelledby', 'aria-pressed', 'title', 'data-title', 'data-icon', 'hidden', 'class'],
    })
    const timer = setTimeout(() => finish('unconfirmed'), wait)
    action.button.click()
    check()
  })
}
