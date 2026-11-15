export const vkViewChannel = 'vk-view:command'
export const vkViewCommands = ['open', 'close', 'logout'] as const

export type VkViewCommand = typeof vkViewCommands[number]

export interface AppBridge {
  commandVkView(command: VkViewCommand): Promise<void>
}
