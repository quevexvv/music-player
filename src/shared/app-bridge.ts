export const vkWindowStartChannel = 'vk-window:start'
export const vkWindowUnavailableChannel = 'vk-window:unavailable'

export interface VkWindowBridge {
  start(): Promise<void>
  onUnavailable(handler: () => void): () => void
}
