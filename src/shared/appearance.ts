export const appearanceChannel = 'appearance:command'

export interface Theme {
  background: string
  accent: string
}

export const defaultTheme: Theme = { background: '#111317', accent: '#bed9c8' }

export function parseTheme(value: unknown): Theme | undefined {
  if (!value || typeof value !== 'object' || !('background' in value) || !('accent' in value)) return
  const { background, accent } = value
  const color = /^#[0-9a-f]{6}$/i
  if (typeof background === 'string' && color.test(background) && typeof accent === 'string' && color.test(accent)) {
    return { background, accent }
  }
}
