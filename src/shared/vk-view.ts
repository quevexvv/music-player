import type { LocalTrack } from './local-track'
import type { VkMusicCommand, VkMusicResult } from './vk-music'

export const vkViewChannel = 'vk-view:command'
export const vkMusicChannel = 'vk-music:command'
export const vkSaveChannel = 'vk-music:save'
export const vkViewCommands = ['open', 'close', 'logout', 'status'] as const

export type VkViewCommand = typeof vkViewCommands[number]
export type VkSessionMode = 'persistent' | 'temporary'
export type VkSessionNotice = 'saved-session-unavailable'
export type VkSaveResult = 'saved' | 'canceled' | 'unavailable' | 'failed'

export interface AppBridge {
  commandLocalTrack(command: 'current' | 'select'): Promise<LocalTrack | null>
  commandVkMusic(command: VkMusicCommand): Promise<VkMusicResult>
  saveVkTrack(): Promise<VkSaveResult>
  commandVkView(command: 'status'): Promise<VkSessionMode>
  commandVkView(command: Exclude<VkViewCommand, 'status'>): Promise<VkSessionNotice | void>
}
