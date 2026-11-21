export const libraryChannel = 'library:command'
export const libraryChangedChannel = 'library:changed'
export const libraryPageSize = 60

export interface LibraryTrack {
  id: string
  title: string
  artist: string
  album: string
  duration: number
  artwork: string | null
  available: boolean
}

export interface TrackQuery {
  search: string
  album: string
  playlist: string
}

export interface LibraryPage {
  tracks: LibraryTrack[]
  total: number
}

export interface LibraryState {
  folders: { id: string; name: string; state: 'ready' | 'scanning' | 'unavailable' | 'error'; errors: number }[]
  playlists: { id: string; name: string }[]
}

export type RepeatMode = 'off' | 'all' | 'one'

export interface LocalQueue {
  track: LibraryTrack | null
  following: LibraryTrack[]
  active: boolean
  position: number
  shuffle: boolean
  repeat: RepeatMode
  index: number
  length: number
}

export type LibraryCommand =
  | { type: 'state' }
  | { type: 'add-folder' }
  | { type: 'queue' }
  | { type: 'trash-track'; track: string }
  | { type: 'scan' | 'cancel-scan' | 'remove-folder'; id: string }
  | { type: 'page'; query: TrackQuery; offset: number }
  | { type: 'create-playlist'; name: string }
  | { type: 'rename-playlist'; id: string; name: string }
  | { type: 'add-track' | 'remove-track'; id: string; track: string }
  | { type: 'move-track'; id: string; track: string; delta: -1 | 1 }
  | { type: 'play'; track: string; query: TrackQuery }
  | { type: 'step'; direction: 'next' | 'previous' | 'ended'; track: string }
  | { type: 'position'; track: string; seconds: number }
  | { type: 'shuffle'; enabled: boolean }
  | { type: 'repeat'; mode: RepeatMode }

export type LibraryResult<C extends LibraryCommand> =
  C extends { type: 'page' } ? LibraryPage :
  C extends { type: 'step' } ? LocalQueue & { advanced: boolean } :
  C extends { type: 'queue' | 'play' | 'shuffle' | 'repeat' } ? LocalQueue :
  C extends { type: 'state' } ? LibraryState :
  C extends { type: 'create-playlist' } ? string : void

export function trackAudioUrl(id: string): string {
  return `vk-local-audio://library/track/${id}`
}
