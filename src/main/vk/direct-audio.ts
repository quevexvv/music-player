export const audioAssetDomains = ['okcdn.ru', 'userapi.com', 'vkuseraudio.net', 'vkuseraudio.ru', 'vkuseraudio.com'] as const
export const audioCdnDomains = [...audioAssetDomains, 'vk.com', 'vk.ru'] as const

export function matchesDomain(host: string, domains: readonly string[]): boolean {
  return domains.some(domain => host === domain || host.endsWith(`.${domain}`))
}

export interface DirectTrack {
  url: URL
  duration: number
}

export function directAudioUrl(value: string): URL | null {
  if (value.length > 8192) return null
  const url = URL.parse(value)
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port ||
    !matchesDomain(url.hostname, audioCdnDomains)) return null
  url.hash = ''
  return url
}

export function readDirectTrack(value: unknown): DirectTrack | null {
  if (!value || typeof value !== 'object' || !('directUrl' in value) || typeof value.directUrl !== 'string' ||
    !('duration' in value) || typeof value.duration !== 'number' ||
    !Number.isFinite(value.duration) || value.duration <= 0) return null
  const url = directAudioUrl(value.directUrl)
  return url ? { url, duration: value.duration } : null
}

export function isCompleteMp3(bytes: Buffer, expectedSeconds: number): boolean {
  let start = 0
  let end = bytes.length
  if (bytes.toString('ascii', 0, 3) === 'ID3') {
    if (end < 10 || ![2, 3, 4].includes(bytes[3]) || bytes.subarray(6, 10).some(byte => byte >= 128)) return false
    const tagSize = bytes.subarray(6, 10).reduce((size, byte) => size * 128 + byte, 0)
    start = 10 + tagSize + (bytes[3] === 4 && (bytes[5] & 0x10) ? 10 : 0)
  }
  if (end >= 128 && bytes.toString('ascii', end - 128, end - 125) === 'TAG') end -= 128

  const mpeg1Rates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
  const mpeg2Rates = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
  const sampleRates = [44100, 48000, 32000]
  let seconds = 0
  let frames = 0
  while (start + 4 <= end) {
    const version = (bytes[start + 1] >> 3) & 3
    const layer = (bytes[start + 1] >> 1) & 3
    const bitrateIndex = bytes[start + 2] >> 4
    const rateIndex = (bytes[start + 2] >> 2) & 3
    if (bytes[start] !== 0xff || (bytes[start + 1] & 0xe0) !== 0xe0 ||
      version === 1 || layer !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return false
    const mpeg1 = version === 3
    const rate = sampleRates[rateIndex] / (mpeg1 ? 1 : version === 2 ? 2 : 4)
    const bitrate = (mpeg1 ? mpeg1Rates : mpeg2Rates)[bitrateIndex]
    const padding = (bytes[start + 2] >> 1) & 1
    start += Math.floor((mpeg1 ? 144_000 : 72_000) * bitrate / rate) + padding
    seconds += (mpeg1 ? 1152 : 576) / rate
    frames++
  }
  return start === end && frames >= 2 && Math.abs(seconds - expectedSeconds) <= 0.5
}
