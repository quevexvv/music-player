import type { LocalTrack, LocalTrackCommand } from './local-track'
import type { VkMusicCommand, VkMusicResult } from './vk-music'
import type { VkSaveResult, VkSessionMode, VkSessionNotice, VkViewCommand } from './vk-view'

export const stopLocalPlaybackChannel = 'playback:stop-local'
export const playbackStopTimeoutMs = 1500

export interface AppBridge {
  onStopLocalPlayback(handler: () => boolean): () => void
  commandLocalTrack(command: LocalTrackCommand): Promise<LocalTrack | null>
  commandVkMusic(command: VkMusicCommand): Promise<VkMusicResult>
  saveVkTrack(): Promise<VkSaveResult>
  commandVkView(command: 'status'): Promise<VkSessionMode>
  commandVkView(command: Exclude<VkViewCommand, 'status'>): Promise<VkSessionNotice | void>
}
