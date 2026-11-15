import type { LocalTrack } from './local-track'
import type { VkMusicCommand, VkMusicResult } from './vk-music'

export const vkViewChannel = 'vk-view:command'
export const vkMusicChannel = 'vk-music:command'
export const vkViewCommands = ['open', 'close', 'logout', 'status'] as const

export type VkViewCommand = typeof vkViewCommands[number]
export type VkSessionMode = 'persistent' | 'temporary'
export type VkSessionNotice = 'saved-session-unavailable'

export interface AppBridge {
  commandLocalTrack(command: 'current' | 'select'): Promise<LocalTrack | null>
  commandVkMusic(command: VkMusicCommand): Promise<VkMusicResult>
  commandVkView(command: 'status'): Promise<VkSessionMode>
  commandVkView(command: Exclude<VkViewCommand, 'status'>): Promise<VkSessionNotice | void>
}
