export const vkViewChannel = 'vk-view:command'
export const vkMusicChannel = 'vk-music:command'
export const vkMusicChangedChannel = 'vk-music:changed'
export const vkCollectionsChannel = 'vk-music:collection'
export const vkSaveChannel = 'vk-music:save'
export const vkAddTrackChannel = 'vk-music:add-track'
export const vkViewCommands = [
  'open', 'close', 'show', 'hide', 'use-local-audio', 'use-vk-audio', 'logout', 'status',
  'use-native-view', 'use-integrated-view', 'retry', 'diagnostics', 'view-state',
] as const

export type VkViewCommand = typeof vkViewCommands[number]
export type VkSessionMode = 'persistent' | 'temporary'
export type VkSessionNotice = 'saved-session-unavailable'
export interface VkDiagnostics { appVersion: string; electronVersion: string }
export interface VkViewState { open: boolean; nativeMode: boolean; playbackEnabled: boolean }
export type VkSaveResult = 'saved' | 'saved-with-incomplete-metadata' | 'saved-without-artwork' | 'canceled' | 'unavailable' | 'failed'
export const vkAddTrackResults = ['added', 'already-added', 'removed', 'unconfirmed', 'unavailable'] as const
export type VkAddTrackResult = typeof vkAddTrackResults[number]
export interface VkTrackMembership { added: boolean; trackKey: string }

export function isVkTrackKey(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
}
export const vkAddTrackFailures = ['no-current-track', 'no-player', 'track-mismatch', 'no-add-control', 'ambiguous'] as const
export type VkAddTrackFailure = typeof vkAddTrackFailures[number]
