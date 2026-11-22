const vkSiteOrigins = new Set(['https://vk.com', 'https://vk.ru'])

export function isVkSiteOrigin(origin: string): boolean {
  return vkSiteOrigins.has(origin)
}

export function isVkMusicPage(url: string): boolean {
  const target = URL.parse(url)
  return target !== null && !target.username && !target.password && isVkSiteOrigin(target.origin) &&
    (target.pathname === '/audio' || /^\/audios-?\d{1,20}$/.test(target.pathname))
}
