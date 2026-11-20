/// <reference lib="dom" />

import type { VkMusicCommand, VkMusicResult } from '../shared/vk-music'

export function readVkMusicDocument(page: Document, command: VkMusicCommand): VkMusicResult {
  const toggle = page.querySelector<HTMLButtonElement>('button[data-testid="AudioStreamMix_TogglePlayingAction"]')
  const settings = page.querySelector<HTMLButtonElement>('button[data-testid="AudioStreamMix_OpenSettingsAction"]')
  const isUsable = (button: HTMLButtonElement | null): button is HTMLButtonElement =>
    button !== null && !button.disabled && button.getClientRects().length > 0

  let mix: VkMusicResult['state']['mix'] = 'unavailable'
  if (toggle && toggle.getClientRects().length > 0) {
    const active = toggle.getAttribute('data-testactive')
    if (toggle.getAttribute('aria-busy') === 'true') mix = 'loading'
    else if (active === 'true' && toggle.querySelector('[data-testid="AudioPauseIcon"]')) mix = 'playing'
    else if (active === 'false' && toggle.querySelector('[data-testid="AudioPlayIcon"]')) mix = 'paused'
  }

  const titles = new Set(
    Array.from(page.querySelectorAll('[data-testid="RecomsAlgoritmCard_Title"]'))
      .filter((node) => node.getClientRects().length > 0)
      .map((node) => node.textContent?.trim()),
  )
  const genreHeader = page.querySelector('[data-testid="AudioCatalog_BlockHeaderGenres"]')
  const state: VkMusicResult['state'] = {
    mix,
    mixSettingsVisible: isUsable(settings),
    collections: {
      forYou: titles.has('Для вас'),
      discoveries: titles.has('Открытия'),
      newReleases: titles.has('Новинки'),
      genres: Boolean(genreHeader?.getClientRects().length),
    },
  }

  if (command === 'toggle-mix' && (mix === 'playing' || mix === 'paused') && isUsable(toggle)) {
    toggle.click()
    return { state, dispatched: true }
  }
  if (command === 'open-mix-settings' && isUsable(settings)) {
    settings.click()
    return { state, dispatched: true }
  }
  return { state, dispatched: false }
}
