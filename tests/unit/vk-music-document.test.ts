import { expect, test, vi } from 'vitest'
import { readVkMusicDocument } from '../../src/preload/vk-music-document'

interface ButtonFixture {
  attributes?: Record<string, string | undefined>
  hidden?: boolean
  disabled?: boolean
  icon?: 'AudioPlayIcon' | 'AudioPauseIcon'
  text?: string
}

function button({ attributes = {}, hidden = false, disabled = false, icon, text }: ButtonFixture = {}) {
  const ownerDocument = {
    defaultView: { getComputedStyle: () => ({ visibility: hidden ? 'hidden' : 'visible' }) },
    getElementById: (id: string) => id === 'settings-label' ? { textContent: 'Настройки VK Микса' } : null,
  }
  const control = {
    click: vi.fn(),
    getAttribute: (name: string) => attributes[name] ?? null,
    getClientRects: () => [true],
    closest: (selector: string) => {
      if (selector.startsWith('button')) return control
      if (selector === '[aria-disabled="true"]' && attributes['aria-disabled'] === 'true') return control
      return null
    },
    matches: (selector: string) => selector === ':disabled' && disabled,
    ownerDocument,
    querySelector: (selector: string) => icon && selector.includes(icon) ? {} : null,
    textContent: text ?? '',
  }
  return control
}

function documentWith({
  buttons = [], toggle = [], settings = [], titles = [],
}: {
  buttons?: ReturnType<typeof button>[]
  toggle?: ReturnType<typeof button>[]
  settings?: ReturnType<typeof button>[]
  titles?: string[]
} = {}): Document {
  return {
    querySelector: () => null,
    querySelectorAll: (selector: string) => {
      if (selector.includes('TogglePlayingAction')) return toggle
      if (selector.includes('OpenSettingsAction')) return settings
      if (selector.includes('RecomsAlgoritmCard_Title')) {
        return titles.map(text => button({ text }))
      }
      if (selector.includes('AudioCatalog_') || selector.startsWith('main ')) return []
      return buttons
    },
  } as unknown as Document
}

test('does not offer controls or collections absent from the site', () => {
  expect(readVkMusicDocument(documentWith(), 'toggle-mix')).toEqual({
    state: {
      mix: 'unavailable',
      mixSettingsVisible: false,
      controls: { mix: 'missing', settings: 'missing' },
      collections: { forYou: 'unavailable', discoveries: 'unavailable', newReleases: 'unavailable', dailyPlaylists: 'unavailable', genres: 'unavailable' },
    },
    dispatched: false,
    failure: 'missing',
  })
})

test.each([
  { attributes: { 'data-testactive': 'true' }, expected: 'playing' },
  { icon: 'AudioPlayIcon', expected: 'paused' },
  { attributes: { 'aria-pressed': 'true' }, expected: 'playing' },
  { attributes: { 'data-testactive': 'true' }, icon: 'AudioPlayIcon', expected: 'ready' },
  { expected: 'ready' },
] as const)('dispatches the recognized Mix toggle with $expected playback state', ({ expected, ...fixture }) => {
  const toggle = button(fixture)
  const page = documentWith({ toggle: [toggle], titles: ['Для вас'] })
  const result = readVkMusicDocument(page, 'toggle-mix')
  expect(result.state.mix).toBe(expected)
  expect(result.state.collections).toEqual({
    forYou: 'locate', discoveries: 'unavailable', newReleases: 'unavailable', dailyPlaylists: 'unavailable', genres: 'unavailable',
  })
  expect(result.dispatched).toBe(true)
  expect(toggle.click).toHaveBeenCalledOnce()
})

test('finds an explicitly named Mix tile without test IDs or a state icon', () => {
  const toggle = button({ text: ' Слушать\u00a0VK Микс ' })
  const other = button({ attributes: { 'aria-label': 'Воспроизвести', 'aria-pressed': 'false' }, icon: 'AudioPlayIcon' })
  const page = documentWith({ buttons: [other, toggle] })

  expect(readVkMusicDocument(page, 'inspect')).toMatchObject({ state: { mix: 'paused' }, dispatched: false })
  expect(toggle.click).not.toHaveBeenCalled()
  expect(readVkMusicDocument(page, 'toggle-mix')).toMatchObject({ dispatched: true, state: { mix: 'paused' } })
  expect(toggle.click).toHaveBeenCalledOnce()
  expect(other.click).not.toHaveBeenCalled()
})

test('opens uniquely named Mix settings from an accessible label reference', () => {
  const settings = button({ attributes: { 'aria-labelledby': 'settings-label' } })
  const page = documentWith({ buttons: [settings] })
  expect(readVkMusicDocument(page, 'open-mix-settings')).toMatchObject({
    dispatched: true, state: { mixSettingsVisible: true },
  })
  expect(settings.click).toHaveBeenCalledOnce()
})

test('prefers the visible legacy control to fallback labels without selecting hidden duplicates', () => {
  const visible = button()
  const hidden = button({ hidden: true })
  const named = button({ text: 'Слушать VK Микс' })
  const page = documentWith({ toggle: [hidden, visible], buttons: [hidden, visible, named] })
  expect(readVkMusicDocument(page, 'toggle-mix').dispatched).toBe(true)
  expect(visible.click).toHaveBeenCalledOnce()
  expect(hidden.click).not.toHaveBeenCalled()
  expect(named.click).not.toHaveBeenCalled()
})

test('refuses loading, disabled and ambiguous controls', () => {
  const loading = button({ attributes: { 'aria-busy': 'true' } })
  const disabled = button({ attributes: { 'aria-disabled': 'true', title: 'Настройки микса' } })
  const first = button({ text: 'Слушать VK Микс' })
  const second = button({ attributes: { 'aria-label': 'Запустить VK Микс' } })

  expect(readVkMusicDocument(documentWith({ toggle: [loading] }), 'toggle-mix')).toMatchObject({
    dispatched: false, failure: 'loading', state: { mix: 'loading' },
  })
  expect(readVkMusicDocument(documentWith({ buttons: [disabled] }), 'open-mix-settings')).toMatchObject({
    dispatched: false, failure: 'disabled', state: { mixSettingsVisible: false },
  })
  expect(readVkMusicDocument(documentWith({ buttons: [first, second] }), 'toggle-mix')).toMatchObject({
    dispatched: false, failure: 'ambiguous', state: { mix: 'unavailable' },
  })
  for (const control of [loading, disabled, first, second]) expect(control.click).not.toHaveBeenCalled()
})
