/// <reference lib="dom" />

import { contextBridge } from 'electron'
import type { VkAddTrackFailure, VkAddTrackResult } from '../shared/vk-view'

const playerSelector = '.audio_page_player, .audio_page_player2, .top_audio_player, [data-testid="AudioPagePlayer"], [data-testid="TopAudioPlayer"]'
const playerCandidates = '[class*="player" i], [id*="player" i], [data-testid*="player" i]'
const nativeAddSelector = '.audio_page_player__add, .top_audio_player_add, [data-testid="AudioPlayer_AddToMyMusic"]'
const actionSelector = `button, [role="button"], [tabindex="0"], ${nativeAddSelector}`
const plusSelector = '[data-icon="add_24" i], [data-icon="add_24_outline" i], [class~="vkuiIcon--add_24"], [class~="vkuiIcon--add_outline_24"]'
const dislikeSelector = '[data-icon*="dislike" i], [class*="vkuiIcon--dislike" i]'
const checkedSelector = '[data-icon="done_24" i], [class~="vkuiIcon--done_24"], .audio_page_player__add--added'
const queueSelector = '.audio_row, [role="listitem"], [role="list"], li, ol, ul'
const addLabels = new Set([
  'добавить в мою музыку', 'добавить трек в мою музыку', 'добавить в мои аудиозаписи', 'добавить в аудиозаписи',
  'добавить в мои треки', 'добавить в музыку', 'add to my music',
])
const addedLabels = new Set([
  'убрать из моей музыки', 'удалить из моей музыки', 'удалить трек из моей музыки', 'убрать трек из моей музыки',
  'удалить из моих аудиозаписей', 'убрать из моих аудиозаписей', 'удалить из аудиозаписей',
  'удалить из моих треков', 'убрать из моих треков', 'добавлено в мою музыку', 'remove from my music', 'added to my music',
])

interface TrackName { title: string; artist: string }

// While the native control has not acknowledged an add, a repeat click could toggle it back.
const unconfirmedTracks = new Set<string>()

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
  for (const node of Array.from(player.querySelectorAll<HTMLElement>('a, span, div')).slice(0, 128)) {
    const text = node.textContent
    if (!text || text.length > 1024 || node.closest(queueSelector) || node.querySelector(queueSelector) || !visible(node)) continue
    shown.add(normalized(text))
  }
  if (shown.has(track.title) && shown.has(track.artist)) return true
  return [' — ', ' – ', ' - '].some(separator => shown.has(track.artist + separator + track.title))
}

function actionLabels(button: HTMLElement): string[] {
  const document = button.ownerDocument
  const labelledBy = button.getAttribute('aria-labelledby')?.split(/\s+/)
    .map(id => document.getElementById(id)?.textContent ?? '').join(' ')
  return [button.getAttribute('aria-label'), labelledBy, button.getAttribute('title'), button.getAttribute('data-title')]
    .map(label => normalized((label ?? '').replace(/[«»“”„"]/g, '')))
}

function isNearDislike(button: HTMLElement): boolean {
  for (const adjacent of [button.nextElementSibling, button.parentElement?.nextElementSibling]) {
    if (adjacent?.matches(dislikeSelector) || adjacent?.querySelector(dislikeSelector)) return true
    if (adjacent instanceof HTMLElement && actionLabels(adjacent).includes('не нравится')) return true
  }
  return false
}

function trackAction(page: Document, track: TrackName): HTMLElement | 'already-added' | VkAddTrackFailure {
  const available = new Set<HTMLElement>()
  let visiblePlayer = false
  let matchingPlayer = false
  const knownPlayers = Array.from(page.querySelectorAll<HTMLElement>(playerSelector))
  const otherPlayers = Array.from(page.querySelectorAll<HTMLElement>(playerCandidates)).slice(0, 96)
  for (const player of new Set([...knownPlayers, ...otherPlayers])) {
    if (!visible(player)) continue
    visiblePlayer = true
    if (!showsTrack(player, track)) continue
    matchingPlayer = true
    const candidates = player.querySelectorAll<HTMLElement>(actionSelector)
    if (candidates.length > 32) continue
    for (const button of candidates) {
      // The now-playing controls may share a wrapper with a queue.
      if (!visible(button) || button.closest(queueSelector)) continue
      const labels = actionLabels(button)
      const native = button.matches(nativeAddSelector)
      const hasPlus = button.matches(plusSelector) || Boolean(button.querySelector(plusSelector))
      const namedAdd = labels.some(label => addLabels.has(label))
      const genericAdd = labels.some(label => label === 'добавить' || label === 'добавить себе' || label === 'добавить аудиозапись') &&
        (native || hasPlus)
      const checked = button.getAttribute('aria-pressed') === 'true' ||
        button.matches(checkedSelector) || Boolean(button.querySelector(checkedSelector))
      if (labels.some(label => addedLabels.has(label)) || (checked && (native || namedAdd || genericAdd))) {
        return 'already-added'
      }
      const isolatedPlus = hasPlus && labels.every(label => !label) && (native || isNearDislike(button))
      if ((namedAdd || genericAdd || isolatedPlus) &&
        typeof button.click === 'function' && !button.matches(':disabled') &&
        !button.closest('[aria-disabled="true"], [aria-busy="true"]') && !checked) available.add(button)
    }
  }
  if (available.size === 1) return available.values().next().value!
  if (available.size > 1) return 'ambiguous'
  if (!visiblePlayer) return 'no-player'
  return matchingPlayer ? 'no-add-control' : 'track-mismatch'
}

export async function addCurrentVkTrack(page: Document, deadline: number): Promise<VkAddTrackResult | { result: 'unavailable'; failure: VkAddTrackFailure }> {
  const track = currentTrack()
  if (Date.now() >= deadline) return 'unavailable'
  if (!track) return { result: 'unavailable', failure: 'no-current-track' }
  const key = JSON.stringify([track.title, track.artist])
  const action = trackAction(page, track)
  if (action === 'already-added') {
    unconfirmedTracks.delete(key)
    return action
  }
  if (typeof action === 'string') return { result: 'unavailable', failure: action }
  if (!action.isConnected || !sameTrack(currentTrack(), track)) return 'unavailable'
  if (unconfirmedTracks.has(key)) return 'unconfirmed'
  if (unconfirmedTracks.size >= 32) return 'unavailable'
  const wait = Math.min(1200, deadline - Date.now() - 100)
  if (wait <= 0) return 'unavailable'

  unconfirmedTracks.add(key)
  return new Promise(resolve => {
    const finish = (result: VkAddTrackResult) => {
      observer.disconnect()
      clearTimeout(timer)
      if (result === 'added') unconfirmedTracks.delete(key)
      resolve(result)
    }
    const check = () => {
      if (!sameTrack(currentTrack(), track)) finish('unconfirmed')
      else if (trackAction(page, track) === 'already-added') finish('added')
    }
    const observer = new MutationObserver(check)
    observer.observe(page.body, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['aria-label', 'aria-labelledby', 'aria-pressed', 'title', 'data-title', 'data-icon', 'hidden', 'class'],
    })
    const timer = setTimeout(() => finish('unconfirmed'), wait)
    action.click()
    check()
  })
}
