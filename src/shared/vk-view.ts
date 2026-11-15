export const vkViewChannel = 'vk-view:command'
export const vkViewCommands = ['open', 'close', 'logout', 'status'] as const

export type VkViewCommand = typeof vkViewCommands[number]
export type VkSessionMode = 'persistent' | 'temporary'
export type VkSessionNotice = 'saved-session-unavailable'

export interface AppBridge {
  commandVkView(command: 'status'): Promise<VkSessionMode>
  commandVkView(command: Exclude<VkViewCommand, 'status'>): Promise<VkSessionNotice | void>
}
