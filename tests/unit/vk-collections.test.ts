import { expect, test, vi } from 'vitest'
import { openVkCollection, readVkCollections } from '../../src/preload/vk-collections'

interface ElementFixture {
  text?: string
  ancestor?: HTMLElement
  ariaLabel?: string
  href?: string
  target?: string
  hidden?: boolean
  disabled?: boolean
}

function element({ text, ancestor, ariaLabel, href, target, hidden, disabled }: ElementFixture = {}) {
  const click = vi.fn()
  const scrollIntoView = vi.fn()
  const node = {
    ownerDocument: {
      URL: 'https://vk.ru/audio',
      defaultView: { getComputedStyle: () => ({ visibility: hidden ? 'hidden' : 'visible' }) },
      querySelector: () => null,
    },
    click,
    scrollIntoView,
    href,
    target,
    textContent: text,
    hasAttribute: () => false,
    getAttribute: (attribute: string) => attribute === 'aria-label' ? ariaLabel ?? null : null,
    getClientRects: () => [true],
    matches: (selector: string) => (selector === 'a[href]' && Boolean(href)) || (selector === ':disabled' && disabled),
    closest: (selector: string) => selector.startsWith('a[href]') ? ancestor ?? null : null,
  }
  return { dom: node as unknown as HTMLElement, click, scrollIntoView }
}

function page(fixtures: { cards?: HTMLElement[]; genres?: HTMLElement[]; headings?: HTMLElement[]; navigation?: HTMLElement[] } = {}): Document {
  return {
    querySelectorAll: (selector: string) => {
      if (selector.includes('RecomsAlgoritmCard_Title')) return fixtures.cards ?? []
      if (selector.includes('AudioCatalog_BlockHeaderGenres')) return fixtures.genres ?? []
      if (selector.includes('[role="tab"]')) return fixtures.navigation ?? []
      return fixtures.headings ?? []
    },
  } as unknown as Document
}

test('offers only current, uniquely visible collection markers', () => {
  const forYou = element({ text: ' Для\u00a0вас ' })
  const older = element({ text: 'Для вас', hidden: true })
  const firstDiscoveries = element({ text: 'Открытия' })
  const secondDiscoveries = element({ text: 'Открытия' })
  const longReleaseTitle = element({ text: `Новинки ${'длинное название '.repeat(100)}` })
  const daily = element({ text: 'Плейлисты дня' })
  const genres = element()
  expect(readVkCollections(page({
    cards: [older.dom, forYou.dom, firstDiscoveries.dom, secondDiscoveries.dom, longReleaseTitle.dom],
    headings: [daily.dom], genres: [genres.dom],
  }))).toEqual({
    forYou: 'locate', discoveries: 'unavailable', newReleases: 'unavailable', dailyPlaylists: 'locate', genres: 'locate',
  })
  expect(readVkCollections(page())).toEqual({
    forYou: 'unavailable', discoveries: 'unavailable', newReleases: 'unavailable',
    dailyPlaylists: 'unavailable', genres: 'unavailable',
  })
})

test('opens the current VK card once after the SPA replaces its elements', () => {
  const previous = element({ href: 'https://vk.ru/audio?z=fixture-playlist-1' })
  const current = element({ href: 'https://vk.ru/audio?z=fixture-playlist-2' })
  const fixtures = { cards: [element({ text: 'Для вас', ancestor: previous.dom }).dom] }
  const document = page(fixtures)
  expect(readVkCollections(document).forYou).toBe('open')
  fixtures.cards = [element({ text: 'Для вас', ancestor: current.dom }).dom]
  expect(openVkCollection(document, 'forYou')).toBe('open')
  expect(previous.click).not.toHaveBeenCalled()
  expect(current.click).toHaveBeenCalledOnce()
  expect(current.scrollIntoView).not.toHaveBeenCalled()
  fixtures.cards = []
  expect(openVkCollection(document, 'forYou')).toBe('unavailable')
  expect(current.click).toHaveBeenCalledOnce()
})

test.each([
  { href: 'https://example.com/audio?z=fixture' },
  { href: 'https://vk.ru/away.php?to=fixture' },
  { href: 'https://vk.ru/audio' },
  { href: 'https://vk.ru/audio?z=fixture', target: '_blank' },
  { ariaLabel: 'Воспроизвести' },
  { ariaLabel: 'Открыть для вас', disabled: true },
])('locates the marker if its containing action is unsuitable (%j)', attributes => {
  const control = element(attributes)
  const marker = element({ text: 'Для вас', ancestor: control.dom })
  expect(openVkCollection(page({ cards: [marker.dom] }), 'forYou')).toBe('locate')
  expect(marker.scrollIntoView).toHaveBeenCalledOnce()
  expect(control.click).not.toHaveBeenCalled()
})

test('opens the native overview or exposes a known marker without guessing a route', () => {
  const overview = element({ text: 'Обзор' })
  const imitation = element({ text: 'Другой обзор' })
  const genres = element()
  const fixtures = { navigation: [overview.dom, imitation.dom], genres: [genres.dom] }
  const document = page(fixtures)
  expect(openVkCollection(document, 'overview')).toBe('open')
  expect(overview.click).toHaveBeenCalledOnce()
  expect(imitation.click).not.toHaveBeenCalled()
  fixtures.navigation = []
  expect(openVkCollection(document, 'overview')).toBe('locate')
  expect(genres.scrollIntoView).toHaveBeenCalledOnce()
  expect(openVkCollection(page(), 'overview')).toBe('unavailable')
})

test('opens the account audio overview and locates a semantically marked genre heading', () => {
  const overview = element({ text: 'Обзор', href: 'https://vk.ru/audios123456?section=all' })
  const genres = element({ text: 'Жанры' })
  const document = page({ navigation: [overview.dom], headings: [genres.dom] })
  expect(openVkCollection(document, 'overview')).toBe('open')
  expect(overview.click).toHaveBeenCalledOnce()
  expect(openVkCollection(document, 'genres')).toBe('locate')
  expect(genres.scrollIntoView).toHaveBeenCalledOnce()
})
