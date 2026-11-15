import { expect, test, vi } from 'vitest'
import { readVkMusicDocument } from '../../src/preload/vk-music-document'

test('does not offer controls or collections absent from the site', () => {
  const page = { querySelector: () => null, querySelectorAll: () => [] } as unknown as Document

  expect(readVkMusicDocument(page, 'toggle-mix')).toEqual({
    state: {
      mix: 'unavailable',
      mixSettingsVisible: false,
      collections: { forYou: false, discoveries: false, newReleases: false, genres: false },
    },
    dispatched: false,
  })
})

test('dispatches only when the Mix button state matches its icon', () => {
  const click = vi.fn()
  const toggle = {
    disabled: false,
    click,
    getClientRects: () => [true],
    getAttribute: (name: string) => name === 'data-testactive' ? 'true' : null,
    querySelector: vi.fn(() => null as object | null),
  }
  const page = {
    querySelector: (selector: string) => selector.includes('TogglePlayingAction') ? toggle : null,
    querySelectorAll: () => [{ textContent: 'Для вас', getClientRects: () => [true] }],
  } as unknown as Document

  expect(readVkMusicDocument(page, 'toggle-mix').dispatched).toBe(false)
  expect(click).not.toHaveBeenCalled()

  toggle.querySelector.mockReturnValue({})
  const result = readVkMusicDocument(page, 'toggle-mix')
  expect(result.state.mix).toBe('playing')
  expect(result.state.collections).toEqual({
    forYou: true, discoveries: false, newReleases: false, genres: false,
  })
  expect(result.dispatched).toBe(true)
  expect(click).toHaveBeenCalledOnce()
})
