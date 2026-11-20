import { expect, it } from 'vitest'
import { contrast, defaultTheme, readTheme, themeTokens } from '../../src/renderer/features/appearance/theme'

it('restores valid appearance settings and rejects invalid colors', () => {
  const theme = { background: '#102040', accent: '#e23c87' }
  expect(readTheme(JSON.stringify(theme))).toEqual(theme)
  expect(readTheme('{"background":"#123","accent":"red"}')).toEqual(defaultTheme)
  expect(readTheme('invalid')).toEqual(defaultTheme)
})

it.each([
  { background: '#ffffff', accent: '#000000' },
  { background: '#ffffff', accent: '#ffffff' },
  { background: '#ffffff', accent: '#777777' },
  { background: '#000000', accent: '#32003d' },
  defaultTheme,
])('keeps controls legible with $background and $accent', theme => {
  const style = themeTokens(theme)
  expect(contrast(style['--accent'], style['--surface'])).toBeGreaterThanOrEqual(3.5)
  expect(contrast(style['--accent'], style['--accent-ink'])).toBeGreaterThanOrEqual(4.5)
  expect(contrast(style['--muted'], style['--surface'])).toBeGreaterThanOrEqual(4.5)
  expect(contrast(style['--control-border'], style['--surface'])).toBeGreaterThanOrEqual(3)
})
