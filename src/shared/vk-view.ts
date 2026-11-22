export const vkViewChannel = 'vk-view:command'
export const vkMusicChannel = 'vk-music:command'
export const vkSaveChannel = 'vk-music:save'
export const vkAddTrackChannel = 'vk-music:add-track'
export const vkViewCommands = ['open', 'close', 'show', 'hide', 'use-local-audio', 'use-vk-audio', 'logout', 'status'] as const

export type VkViewCommand = typeof vkViewCommands[number]
export type VkSessionMode = 'persistent' | 'temporary'
export type VkSessionNotice = 'saved-session-unavailable'
export type VkSaveResult = 'saved' | 'saved-with-incomplete-metadata' | 'saved-without-artwork' | 'canceled' | 'unavailable' | 'failed'
export const vkAddTrackResults = ['added', 'already-added', 'unconfirmed', 'unavailable'] as const
export type VkAddTrackResult = typeof vkAddTrackResults[number]
export const vkAddTrackFailures = ['no-current-track', 'no-player', 'track-mismatch', 'no-add-control', 'ambiguous'] as const
export type VkAddTrackFailure = typeof vkAddTrackFailures[number]
