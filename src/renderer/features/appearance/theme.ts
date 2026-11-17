export interface Theme {
  background: string
  accent: string
}

export const defaultTheme: Theme = { background: '#111317', accent: '#bed9c8' }
export const themeStorageKey = 'appearance.theme'
const hexColor = /^#[0-9a-f]{6}$/i

export function readTheme(stored: string | null): Theme {
  try {
    const value = stored === null ? null : JSON.parse(stored)
    if (typeof value?.background === 'string' && hexColor.test(value.background) &&
      typeof value?.accent === 'string' && hexColor.test(value.accent)) {
      return { background: value.background, accent: value.accent }
    }
  } catch {
    // Use the default for invalid data from an earlier session.
  }
  return defaultTheme
}

function channels(color: string): number[] {
  return [1, 3, 5].map(index => Number.parseInt(color.slice(index, index + 2), 16))
}

function mix(first: string, second: string, weight: number): string {
  const target = channels(second)
  const rgb = channels(first).map((value, index) =>
    Math.round(value * (1 - weight) + target[index] * weight).toString(16).padStart(2, '0'))
  return `#${rgb.join('')}`
}

export function contrast(first: string, second: string): number {
  const brightness = (color: string) => channels(color)
    .map(value => value / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
  const a = brightness(first)
  const b = brightness(second)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function ensureContrast(color: string, background: string, minimum: number): string {
  while (contrast(color, background) < minimum) color = mix(color, '#ffffff', 0.12)
  return color
}

export function themeTokens({ background: tint, accent: choice }: Theme) {
  const background = mix(defaultTheme.background, tint, 0.18)
  const surface = mix(background, '#ffffff', 0.035)
  const accent = ensureContrast(choice, surface, 3.5)
  const selected = mix(background, accent, 0.09)
  return {
    '--background': background,
    '--surface': surface,
    '--border': mix(background, '#ffffff', 0.11),
    '--selected': selected,
    '--muted': ensureContrast('#9aa2a5', surface, 4.5),
    '--control-border': ensureContrast('#677276', surface, 3),
    '--accent': accent,
    '--accent-ink': contrast('#000000', accent) >= contrast('#ffffff', accent) ? '#000000' : '#ffffff',
  }
}
