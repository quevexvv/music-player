import { isVkMusicPage, isVkSiteOrigin } from '../../shared/vk-navigation'

export { isVkMusicPage } from '../../shared/vk-navigation'
export const vkMusicUrl = 'https://vk.com/audio'

const vkSitePaths = new Set(['/', '/login', '/login.php'])
const vkAuthOrigins = new Set([
  'https://id.vk.com',
  'https://id.vk.ru',
  'https://login.vk.com',
  'https://login.vk.ru',
])

export function isAllowedVkNavigation(url: string): boolean {
  const target = URL.parse(url)
  if (!target || target.protocol !== 'https:' || target.username || target.password) {
    return false
  }

  return vkAuthOrigins.has(target.origin) || isVkMusicPage(url) ||
    (isVkSiteOrigin(target.origin) && vkSitePaths.has(target.pathname))
}
