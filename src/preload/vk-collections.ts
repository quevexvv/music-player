/// <reference lib="dom" />

import { vkCollectionKeys } from '../shared/vk-collections'
import type { VkCollectionKey, VkCollectionMode, VkCollections, VkCollectionTarget } from '../shared/vk-collections'
import { isVkMusicPage } from '../shared/vk-navigation'

const titles = {
  forYou: ['для вас'],
  discoveries: ['открытия'],
  newReleases: ['новинки'],
  dailyPlaylists: ['плейлисты дня', 'плейлист дня'],
}
const recommendationTitle = '[data-testid="RecomsAlgoritmCard_Title"]'
const genreHeading = '[data-testid="AudioCatalog_BlockHeaderGenres"]'
const sectionHeading = 'main :is(h2, h3), [role="main"] :is(h2, h3), [role="heading"]'
const nativeControl = 'a[href], button, [role="button"], [role="link"]'
const overviewControl = '[role="tab"], nav a[href], [role="navigation"] a[href]'

type Destination = { mode: 'open' | 'locate'; element: HTMLElement }

function label(value: string | null | undefined): string {
  return value && value.length <= 120
    ? value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('ru') : ''
}

function visible(element: Element): boolean {
  const visibility = element.ownerDocument.defaultView?.getComputedStyle(element).visibility
  return element.getClientRects().length > 0 && visibility !== 'hidden' && visibility !== 'collapse' &&
    !element.closest('[hidden], [inert], [aria-hidden="true"]')
}

function controlLabel(control: HTMLElement): string {
  const labelledBy = control.getAttribute('aria-labelledby')?.split(/\s+/).map(
    id => control.ownerDocument.getElementById(id)?.textContent,
  ).filter(Boolean).join(' ')
  return label(labelledBy || control.getAttribute('aria-label') || control.textContent)
}

function canOpen(control: HTMLElement, overview = false): boolean {
  if (!visible(control) || control.matches(':disabled') ||
    control.closest('[aria-disabled="true"], [aria-busy="true"]')) return false

  if (control.matches('a[href]')) {
    const anchor = control as HTMLAnchorElement
    const current = URL.parse(anchor.ownerDocument.URL)
    const target = URL.parse(anchor.href)
    const browsingContext = anchor.target || anchor.ownerDocument.querySelector('base[target]')?.getAttribute('target')
    return current !== null && target !== null && target.origin === current.origin &&
      isVkMusicPage(target.href) &&
      !anchor.hasAttribute('download') && (!browsingContext || browsingContext.toLowerCase() === '_self') &&
      (overview || Boolean(target.search || target.hash))
  }

  return !control.matches('button') || control.getAttribute('type') === 'button' || !control.closest('form')
}

function markerDestination(marker: HTMLElement, allowOpen: boolean): Destination {
  const control = allowOpen ? marker.closest<HTMLElement>(nativeControl) : null
  if (control && canOpen(control)) {
    const name = controlLabel(control)
    const markerLabel = label(marker.textContent)
    if (control.matches('a[href]') || name === markerLabel || name === `открыть ${markerLabel}`) {
      return { mode: 'open', element: control }
    }
  }
  return { mode: 'locate', element: marker }
}

function destinations(page: Document): Map<VkCollectionKey, Destination> {
  const cards = Array.from(page.querySelectorAll<HTMLElement>(recommendationTitle)).filter(visible)
  const result = new Map<VkCollectionKey, Destination>()
  for (const key of vkCollectionKeys) {
    if (key === 'genres') {
      const markers = Array.from(page.querySelectorAll<HTMLElement>(genreHeading)).filter(visible)
      if (!markers.length) {
        markers.push(...Array.from(page.querySelectorAll<HTMLElement>(sectionHeading))
          .filter(heading => label(heading.textContent) === 'жанры' && visible(heading)))
      }
      if (markers.length === 1) result.set(key, markerDestination(markers[0], false))
      continue
    }

    const matching = cards.filter(card => titles[key].includes(label(card.textContent)))
    if (matching.length === 1) result.set(key, markerDestination(matching[0], true))
    if (key === 'dailyPlaylists' && !matching.length) {
      const headings = Array.from(page.querySelectorAll<HTMLElement>(sectionHeading)).filter(
        heading => titles.dailyPlaylists.includes(label(heading.textContent)) && visible(heading),
      )
      if (headings.length === 1) result.set(key, markerDestination(headings[0], false))
    }
  }
  return result
}

export function readVkCollections(page: Document): VkCollections {
  const available = destinations(page)
  return {
    forYou: available.get('forYou')?.mode ?? 'unavailable',
    discoveries: available.get('discoveries')?.mode ?? 'unavailable',
    newReleases: available.get('newReleases')?.mode ?? 'unavailable',
    dailyPlaylists: available.get('dailyPlaylists')?.mode ?? 'unavailable',
    genres: available.get('genres')?.mode ?? 'unavailable',
  }
}

export function openVkCollection(page: Document, target: VkCollectionTarget): VkCollectionMode {
  let destination: Destination | undefined
  if (target === 'overview') {
    const overview = Array.from(page.querySelectorAll<HTMLElement>(overviewControl)).filter(
      control => controlLabel(control) === 'обзор' && canOpen(control, true),
    )
    if (overview.length === 1) destination = { mode: 'open', element: overview[0] }
    else {
      const first = destinations(page).values().next().value
      if (first) destination = { mode: 'locate', element: first.element }
    }
  } else destination = destinations(page).get(target)

  if (!destination) return 'unavailable'
  if (destination.mode === 'open') destination.element.click()
  else destination.element.scrollIntoView({ block: 'start' })
  return destination.mode
}
