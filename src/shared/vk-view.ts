export const vkViewChannel = 'vk-view:command'
export const vkMusicChannel = 'vk-music:command'
export const vkSaveChannel = 'vk-music:save'
export const vkViewCommands = ['open', 'close', 'show', 'hide', 'use-local-audio', 'use-vk-audio', 'logout', 'status'] as const

export type VkViewCommand = typeof vkViewCommands[number]
export type VkSessionMode = 'persistent' | 'temporary'
export type VkSessionNotice = 'saved-session-unavailable'
export type VkSaveResult = 'saved' | 'canceled' | 'unavailable' | 'failed'
