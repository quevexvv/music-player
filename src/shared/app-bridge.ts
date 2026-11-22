import type { Theme } from './appearance'
import type { LibraryCommand, LibraryResult } from './library'
import type { LocalTrack, LocalTrackCommand } from './local-track'
import type { VkCollectionMode, VkCollectionTarget } from './vk-collections'
import type { VkMusicCommand, VkMusicResult } from './vk-music'
import type { VkAddTrackResult, VkDiagnostics, VkSaveResult, VkSessionMode, VkSessionNotice, VkTrackMembership, VkViewCommand, VkViewState } from './vk-view'

export const stopLocalPlaybackChannel = 'playback:stop-local'
export const playbackStopTimeoutMs = 1500

export interface AppBridge {
  getAppearance(): Promise<Theme | undefined>
  saveAppearance(theme: Theme, migrate?: boolean): Promise<Theme>
  commandLibrary<C extends LibraryCommand>(command: C): Promise<LibraryResult<C>>
  onLibraryChanged(handler: () => void): () => void
  onStopLocalPlayback(handler: () => boolean): () => void
  commandLocalTrack(command: LocalTrackCommand): Promise<LocalTrack | null>
  commandVkMusic(command: VkMusicCommand): Promise<VkMusicResult>
  onVkMusicChanged(handler: (result: VkMusicResult | undefined) => void): () => void
  openVkCollection(target: VkCollectionTarget): Promise<VkCollectionMode>
  saveVkTrack(): Promise<VkSaveResult>
  addVkTrack(): Promise<VkAddTrackResult>
  removeVkTrack(trackKey: string): Promise<VkAddTrackResult>
  getVkTrackMembership(): Promise<VkTrackMembership | undefined>
  commandVkView(command: 'status'): Promise<VkSessionMode>
  commandVkView(command: 'diagnostics'): Promise<VkDiagnostics>
  commandVkView(command: 'view-state'): Promise<VkViewState>
  commandVkView(command: Exclude<VkViewCommand, 'status' | 'diagnostics' | 'view-state'>): Promise<VkSessionNotice | void>
}
