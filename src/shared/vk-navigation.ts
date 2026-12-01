const vkSiteOrigins = new Set(['https://vk.com', 'https://vk.ru'])
const removedMusicSections = new Set(['radio', 'updates'])

export function isVkSiteOrigin(origin: string): boolean {
  return vkSiteOrigins.has(origin)
}

export function isVkMusicPage(url: string): boolean {
  const target = URL.parse(url)
  return target !== null && isMusicUrl(target)
}

export function getMusicHomeRedirect(url: string): string | undefined {
  const target = URL.parse(url)
  if (!target || !isMusicUrl(target) || !removedMusicSections.has(target.searchParams.get('section') ?? '')) return
  return new URL('/audio', target.origin).href
}

function isMusicUrl(target: URL): boolean {
  return !target.username && !target.password && isVkSiteOrigin(target.origin) &&
    (target.pathname === '/audio' || /^\/audios-?\d{1,20}$/.test(target.pathname))
}
