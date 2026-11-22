export const vkCollectionKeys = ['forYou', 'discoveries', 'newReleases', 'dailyPlaylists', 'genres'] as const
export type VkCollectionKey = typeof vkCollectionKeys[number]
export type VkCollectionTarget = VkCollectionKey | 'overview'
export type VkCollectionMode = 'open' | 'locate' | 'unavailable'
export type VkCollections = Record<VkCollectionKey, VkCollectionMode>

export function isVkCollectionTarget(value: unknown): value is VkCollectionTarget {
  return value === 'overview' || vkCollectionKeys.some(key => key === value)
}

export function vkCollectionMode(value: unknown): VkCollectionMode {
  return value === 'open' || value === 'locate' ? value : 'unavailable'
}
