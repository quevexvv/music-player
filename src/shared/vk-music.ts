export const vkPageRequestChannel = 'vk-music:page-request'
export const vkReadTrack = 'read-track'
export const vkCaptureFailures = [
  'observer-missing', 'observer-error', 'no-player', 'multiple-players', 'seeking',
  'src-object', 'untracked-blob', 'mse-without-mp4', 'no-source-buffer',
  'ambiguous-buffer', 'buffer-updating', 'outside-buffer',
  'append-layout', 'append-range', 'append-timing',
  'no-fragment-evidence', 'no-adjacent-fragment',
] as const

export interface VkPageRequest {
  command: typeof vkReadTrack
  url: string
  deadline: number
}
