/// <reference lib="dom" />

import type { VkMixPageFailure, VkMusicCommand, VkMusicResult } from '../shared/vk-music'
import { readVkMixSettings, waitForVkMixSettings } from './vk-mix-settings'

const buttonSelector = 'button, [role="button"], a[tabindex="0"], [tabindex="0"]:not(input, select, textarea)'
const toggleTestId = 'AudioStreamMix_TogglePlayingAction'
const settingsTestId = 'AudioStreamMix_OpenSettingsAction'
const playLabels = new Set(['слушать vk микс', 'запустить vk микс', 'воспроизвести vk микс'])
const pauseLabels = new Set(['приостановить vk микс', 'поставить vk микс на паузу'])
const settingsLabels = new Set(['настройки микса', 'настройки vk микса', 'настроить микс', 'настроить vk микс',
  'параметры микса', 'изменить настройки микса'])
const tilePlayLabels = new Set(['воспроизвести', 'запустить', 'слушать', 'play'])
const tileSettingsLabels = new Set(['настройки', 'настроить', 'настройка рекомендаций',
  'настроить рекомендации', 'настройки рекомендаций', 'персонализация', 'изменить настройки'])
const tilePauseLabels = new Set(['пауза', 'приостановить', 'pause'])
const playIcon = '[data-testid="AudioPlayIcon"], [data-icon="play" i], [data-icon="play_24" i]'
const pauseIcon = '[data-testid="AudioPauseIcon"], [data-icon="pause" i], [data-icon="pause_24" i]'

function normalizeLabel(label: string): string {
  return label.normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('ru')
}

function labels(button: HTMLElement): string[] {
  const labelledBy = button.getAttribute('aria-labelledby')?.split(/\s+/)
    .map((id) => button.ownerDocument.getElementById(id)?.textContent).filter(Boolean).join(' ')
  const iconTitle = button.querySelector('svg title')?.textContent
  return [button.getAttribute('aria-label'), labelledBy, button.getAttribute('title'), iconTitle, button.textContent]
    .map((label) => normalizeLabel(label ?? ''))
    .filter(Boolean)
}

function isDisplayed(button: Element): boolean {
  if (!button.getClientRects().length || button.closest('[hidden], [inert], [aria-hidden="true"]')) return false
  const visibility = button.ownerDocument.defaultView?.getComputedStyle(button).visibility
  return visibility !== 'hidden' && visibility !== 'collapse'
}

function isEnabled(button: HTMLElement): boolean {
  return typeof button.click === 'function' &&
    !button.matches(':disabled') && !button.closest('[aria-disabled="true"]') &&
    button.getAttribute('aria-busy') !== 'true'
}

type ButtonMatch = { button: HTMLElement; inTile?: true } | { failure: VkMixPageFailure }

function controlFailure(match: ButtonMatch): VkMixPageFailure | null {
  if ('failure' in match) return match.failure
  if (match.button.getAttribute('aria-busy') === 'true') return 'loading'
  return isEnabled(match.button) ? null : 'disabled'
}

function bestMatch(buttons: Iterable<HTMLElement>): ButtonMatch | undefined {
  const all = Array.from(buttons)
  const visible = all.filter(isDisplayed)
  if (visible.length === 1) return { button: visible[0] }
  if (visible.length > 1) return { failure: 'ambiguous' }
  if (all.length > 0) return { failure: 'hidden' }
}

// A configured tile can replace its subtitle with the selected settings.
function mixTileScopes(page: Document): HTMLElement[] {
  if (!page.body || !page.defaultView) return []
  const walker = page.createTreeWalker(page.body, page.defaultView.NodeFilter.SHOW_TEXT)
  const headings: HTMLElement[] = []
  const subtitles: HTMLElement[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent
    if (!text || text.length > 80) continue
    const label = normalizeLabel(text)
    const element = node.parentElement
    if (!element || element.closest('header, nav, [role="navigation"]')) continue
    if (label === 'музыкальные рекомендации для вас' && isDisplayed(element)) {
      subtitles.push(element)
    } else if ((label === 'слушать vk микс' || label === 'vk микс') && isDisplayed(element)) {
      headings.push(element)
    }
  }
  function collectScopes(start: HTMLElement | undefined | null, described: boolean): HTMLElement[] {
    const scopes: HTMLElement[] = []
    let scope = start
    for (let depth = 0; depth < 6 && scope && scope !== page.body; depth++, scope = scope.parentElement) {
      const tile = scope
      if (tile.matches('main, [role="main"], body, header, nav')) break
      const matchingHeadings = headings.filter((heading) => tile.contains(heading))
      const buttons = Array.from(tile.querySelectorAll<HTMLElement>(buttonSelector))
      if (tile.matches(buttonSelector)) buttons.push(tile)
      if (matchingHeadings.length > 1 || buttons.length > 8) break
      if (matchingHeadings.length !== 1) continue
      const confirmsMix = described || tile.querySelector(`[data-testid="${toggleTestId}"]`) ||
        buttons.some((button) => isDisplayed(button) && isTilePlaybackControl(button))
      if (confirmsMix) scopes.push(tile)
      if (scopes.length >= 3) break
    }
    return scopes
  }

  const described = subtitles.length === 1 ? collectScopes(subtitles[0].parentElement, true) : []
  if (described.length || headings.length !== 1) return described
  return collectScopes(headings[0].parentElement, false)
}

function hasIcon(button: HTMLElement, selector: string): boolean {
  return button.matches(selector) || Boolean(button.querySelector(selector))
}

function isTilePlaybackControl(button: HTMLElement): boolean {
  return hasIcon(button, `${playIcon}, ${pauseIcon}`) || labels(button).some((label) =>
    playLabels.has(label) || pauseLabels.has(label) || tilePlayLabels.has(label) || tilePauseLabels.has(label))
}

function isDismissControl(button: HTMLElement): boolean {
  return labels(button).some(label => /^(закрыть|убрать|сбросить|удалить)(?: |$)/.test(label))
}

function isConfiguredSettingsControl(button: HTMLElement, tile: HTMLElement): boolean {
  if (!labels(button).length || isDismissControl(button) || isTilePlaybackControl(button)) return false
  let group = button.parentElement
  for (let depth = 0; group && tile.contains(group) && depth < 3; depth++, group = group.parentElement) {
    const controls = Array.from(group.querySelectorAll<HTMLElement>(buttonSelector)).filter(isDisplayed)
    if (controls.length !== 1) {
      return controls.length === 2 && controls.includes(button) &&
        controls.some(control => control !== button && isDismissControl(control))
    }
  }
  return false
}

function findMixButton(
  page: Document, testId: string, hasLabel: (label: string) => boolean,
  scopes: HTMLElement[], matchesTileButton: (button: HTMLElement, tile: HTMLElement) => boolean,
): ButtonMatch {
  const markers = page.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)
  const marked = new Set<HTMLElement>()
  for (const marker of markers) {
    const parent = marker.closest<HTMLElement>(buttonSelector)
    const buttons = parent ? [parent] : marker.querySelectorAll<HTMLElement>(buttonSelector)
    for (const button of buttons) marked.add(button)
  }
  const markerMatch = bestMatch(marked)
  if (markerMatch && ('button' in markerMatch || markerMatch.failure !== 'hidden')) return markerMatch

  const named = Array.from(page.querySelectorAll<HTMLElement>(buttonSelector))
    .filter((button) => labels(button).some(hasLabel))
  const nameMatch = bestMatch(named)
  if (nameMatch && ('button' in nameMatch || nameMatch.failure !== 'hidden')) return nameMatch

  for (const scope of scopes) {
    const buttons = Array.from(scope.querySelectorAll<HTMLElement>(buttonSelector))
    if (scope.matches(buttonSelector)) buttons.push(scope)
    const scoped = bestMatch(buttons.filter(button => matchesTileButton(button, scope)))
    if (scoped) return 'button' in scoped ? { ...scoped, inTile: true } : scoped
  }
  if (markerMatch || nameMatch) return { failure: 'hidden' }
  if (markers.length) return { failure: 'marker-only' }
  if (page.querySelector(`[data-testid^="AudioStreamMix_"]:not([data-testid="${toggleTestId}"], [data-testid="${settingsTestId}"])`)) {
    return { failure: 'marker-family' }
  }
  return { failure: scopes.length ? 'tile-without-control' : 'missing' }
}

function readPlaybackButton(match: ButtonMatch): VkMusicResult['state']['mix'] {
  if (!('button' in match)) return 'unavailable'
  const { button, inTile } = match
  if (button.getAttribute('aria-busy') === 'true') return 'loading'
  if (!isEnabled(button)) return 'unavailable'

  const signals = [button.getAttribute('data-testactive'), button.getAttribute('aria-pressed')]
  const playing = signals.includes('true') || hasIcon(button, pauseIcon)
  const paused = signals.includes('false') || hasIcon(button, playIcon)
  if (playing || paused) return playing === paused ? 'ready' : playing ? 'playing' : 'paused'

  const names = labels(button)
  const canPause = names.some((label) => pauseLabels.has(label) || (inTile && tilePauseLabels.has(label)))
  const canPlay = names.some((label) => playLabels.has(label) || (inTile && tilePlayLabels.has(label)))
  return canPause === canPlay ? 'ready' : canPause ? 'playing' : 'paused'
}

export function readVkMusicDocument(page: Document, command: VkMusicCommand): VkMusicResult {
  const scopes = mixTileScopes(page)
  const toggle = findMixButton(page, toggleTestId,
    (label) => playLabels.has(label) || pauseLabels.has(label), scopes, isTilePlaybackControl)
  const settings = findMixButton(page, settingsTestId, (label) => settingsLabels.has(label), scopes,
    (button, tile) => labels(button).some(label => tileSettingsLabels.has(label)) || isConfiguredSettingsControl(button, tile) ||
      hasIcon(button, '[data-icon="settings" i], [data-icon="settings_24" i], [data-icon="sliders" i]'))
  const mix = readPlaybackButton(toggle)

  const titles = new Set(
    Array.from(page.querySelectorAll('[data-testid="RecomsAlgoritmCard_Title"]'))
      .filter((node) => node.getClientRects().length > 0)
      .map((node) => node.textContent?.trim()),
  )
  const genreHeader = page.querySelector('[data-testid="AudioCatalog_BlockHeaderGenres"]')
  const state: VkMusicResult['state'] = {
    mix,
    mixSettingsVisible: 'button' in settings && isEnabled(settings.button),
    controls: { mix: controlFailure(toggle), settings: controlFailure(settings) },
    collections: {
      forYou: titles.has('Для вас'),
      discoveries: titles.has('Открытия'),
      newReleases: titles.has('Новинки'),
      genres: Boolean(genreHeader?.getClientRects().length),
    },
  }

  if (command === 'inspect') return { state, dispatched: false }
  const target = command === 'toggle-mix' ? toggle : settings
  if ('failure' in target) {
    const region = scopes.at(-1)
    if (!region) return { state, dispatched: false, failure: target.failure }
    const controls = Array.from(region.querySelectorAll<HTMLElement>(buttonSelector)).filter(isDisplayed)
    return {
      state, dispatched: false, failure: target.failure,
      probe: {
        scopes: scopes.length,
        controls: controls.length,
        labelled: controls.filter((control) => labels(control).length).length,
        icons: Math.min(99, region.querySelectorAll('svg').length),
        kinds: controls.map((control) => {
          const names = labels(control)
          if (names.some(name => settingsLabels.has(name) || tileSettingsLabels.has(name))) return 'settings'
          if (names.some(name => playLabels.has(name) || pauseLabels.has(name) || tilePlayLabels.has(name) || tilePauseLabels.has(name))) return 'play'
          if (isDismissControl(control)) return 'dismiss'
          if (names.some(name => /^(фильтры?|режим|жанры?|настроение)(?: |$)/.test(name))) return 'filter'
          if (control.hasAttribute('aria-haspopup')) return 'menu'
          return 'other'
        }),
      },
    }
  }
  if (!isEnabled(target.button)) {
    const failure = target.button.getAttribute('aria-busy') === 'true' ? 'loading' : 'disabled'
    return { state, dispatched: false, failure }
  }
  target.button.click()
  return { state, dispatched: true }
}

export async function handleVkMixCommand(
  page: Document, command: VkMusicCommand, url: string, deadline: number,
): Promise<VkMusicResult> {
  const panelOpen = readVkMixSettings(page) === 'open'
  if (command === 'open-mix-settings' && panelOpen) {
    const result = readVkMusicDocument(page, 'inspect')
    return { ...result, state: { ...result.state, mixSettingsOpen: true } }
  }

  const result = readVkMusicDocument(page, command)
  if (!result.dispatched) return { ...result, state: { ...result.state, mixSettingsOpen: panelOpen } }
  const confirmBy = Math.min(deadline - 100, Date.now() + 2000)
  if (command === 'open-mix-settings') {
    const confirmation = await waitForVkMixSettings(page, url, confirmBy)
    return confirmation === 'open'
      ? { ...result, state: { ...result.state, mixSettingsOpen: true } }
      : { ...result, failure: confirmation }
  }

  while (page.URL === url && Date.now() < confirmBy) {
    const state = readVkMusicDocument(page, 'inspect').state
    if ((state.mix === 'playing' || state.mix === 'paused') && state.mix !== result.state.mix) {
      return { ...result, state: { ...state, mixSettingsOpen: panelOpen } }
    }
    await new Promise<void>(resolve => setTimeout(resolve, 120))
  }
  return { ...result, failure: page.URL === url ? 'not-confirmed' : 'page-changed' }
}
