export const vkPageRequestChannel = 'vk-music:page-request'
export const vkMusicCommands = ['inspect', 'toggle-mix', 'open-mix-settings'] as const
export type VkMusicCommand = typeof vkMusicCommands[number]
export const vkReadTrack = 'read-track'

export interface VkPageRequest {
  command: VkMusicCommand | typeof vkReadTrack
  origin: string
  deadline: number
}

export interface VkMusicState {
  mix: 'unavailable' | 'paused' | 'playing' | 'loading'
  mixSettingsVisible: boolean
  collections: {
    forYou: boolean
    discoveries: boolean
    newReleases: boolean
    genres: boolean
  }
}

export interface VkMusicResult {
  state: VkMusicState
  dispatched: boolean
}
