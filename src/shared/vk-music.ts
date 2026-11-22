import type { VkCollections, VkCollectionTarget } from './vk-collections'

export const vkPageRequestChannel = 'vk-music:page-request'
export const vkMusicCommands = ['inspect', 'toggle-mix', 'open-mix-settings'] as const
export type VkMusicCommand = typeof vkMusicCommands[number]
export const vkReadTrack = 'read-track'
export const vkAddCurrentTrack = 'add-current-track'
export const vkRemoveCurrentTrack = 'remove-current-track'
export const vkReadTrackMembership = 'read-track-membership'
export const vkOpenCollection = 'open-collection'
export const vkCaptureFailures = [
  'observer-missing', 'observer-error', 'no-player', 'multiple-players', 'seeking',
  'src-object', 'untracked-blob', 'mse-without-mp4', 'no-source-buffer',
  'ambiguous-buffer', 'buffer-updating', 'outside-buffer',
  'append-layout', 'append-range', 'append-timing',
  'no-fragment-evidence', 'no-adjacent-fragment',
] as const

export interface VkPageRequest {
  command: VkMusicCommand | typeof vkReadTrack | typeof vkAddCurrentTrack | typeof vkRemoveCurrentTrack | typeof vkReadTrackMembership | typeof vkOpenCollection
  trackKey?: string
  collection?: VkCollectionTarget
  url: string
  deadline: number
}

export interface VkMusicState {
  mix: 'unavailable' | 'paused' | 'playing' | 'loading' | 'ready'
  mixSettingsVisible: boolean
  mixSettingsOpen?: boolean
  controls: { mix: VkMixPageFailure | null; settings: VkMixPageFailure | null }
  collections: VkCollections
}

export const vkMixPageFailures = [
  'missing', 'marker-only', 'hidden', 'ambiguous', 'disabled', 'loading', 'tile-without-control', 'marker-family',
  'not-confirmed', 'page-changed',
] as const
export type VkMixPageFailure = typeof vkMixPageFailures[number]
export type VkMixFailure = VkMixPageFailure | 'no-view' | 'wrong-page' | 'no-reply' | 'invalid-reply' | 'audio-inactive' | 'site-unavailable' | 'ipc'

export const vkMixControlKinds = ['settings', 'play', 'dismiss', 'filter', 'menu', 'other'] as const

export interface VkMusicResult {
  state: VkMusicState
  dispatched: boolean
  failure?: VkMixFailure
  probe?: { scopes: number; controls: number; labelled: number; icons: number; kinds: typeof vkMixControlKinds[number][] }
}
