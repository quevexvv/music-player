export const localTrackChannel = 'local-track:command'
export const localAudioScheme = 'vk-local-audio'

export type LocalTrackCommand = 'current' | 'select'

export interface LocalTrack {
  name: string
  url: string | null
}
