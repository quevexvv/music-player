export const vkMusicUrl = 'https://vk.com/audio'

const vkSiteOrigins = new Set(['https://vk.com', 'https://vk.ru'])
const vkSitePaths = new Set(['/', '/audio', '/login', '/login.php'])
const vkAuthOrigins = new Set([
  'https://id.vk.com',
  'https://id.vk.ru',
  'https://login.vk.com',
  'https://login.vk.ru',
])

export function isVkMusicPage(url: string): boolean {
  const target = URL.parse(url)
  return target !== null && !target.username && !target.password &&
    vkSiteOrigins.has(target.origin) && target.pathname === '/audio'
}

export function isAllowedVkNavigation(url: string): boolean {
  const target = URL.parse(url)
  if (!target || target.protocol !== 'https:' || target.username || target.password) {
    return false
  }

  return vkAuthOrigins.has(target.origin) ||
    (vkSiteOrigins.has(target.origin) && vkSitePaths.has(target.pathname))
}
