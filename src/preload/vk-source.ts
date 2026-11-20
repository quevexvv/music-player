/// <reference lib="dom" />

import { contextBridge } from 'electron'

function observeSource() {
  interface Evidence {
    start: number
    end: number
    samples: number[][]
    header?: number[]
  }

  interface Source {
    evidence: Evidence[]
    header?: number[]
    scale?: number
    buffer?: SourceBuffer
    ambiguous?: boolean
  }

  const sources = new Map<string, Source>()
  const buffers = new WeakMap<SourceBuffer, Source>()
  const players = new Set<HTMLMediaElement>()
  const mediaSources = new WeakMap<MediaSource, Source>()
  const play = HTMLMediaElement.prototype.play
  const create = URL.createObjectURL
  const add = MediaSource.prototype.addSourceBuffer
  const append = SourceBuffer.prototype.appendBuffer
  const remove = SourceBuffer.prototype.remove
  const changeType = SourceBuffer.prototype.changeType

  function box(view: DataView, type: number, start: number, end: number): [number, number] {
    for (let offset = start; offset < end;) {
      const size = view.getUint32(offset)
      if (size < 8 || size > end - offset) break
      if (view.getUint32(offset + 4) === type) return [offset + 8, offset + size]
      offset += size
    }
    throw new Error('Unsupported MP4 layout.')
  }

  function inspectAppend(data: BufferSource) {
    const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const samples: number[][] = []
    let header: number[] | undefined
    let headerStart: number | undefined
    let scale: number | undefined
    let decodeTime: number | undefined
    let media = false
    for (let offset = 0; offset < bytes.length;) {
      const size = view.getUint32(offset)
      const type = view.getUint32(offset + 4)
      const end = offset + size
      if (size < 8 || end > bytes.length) throw new Error('Unsupported MP4 box.')
      if (type === 0x66747970) headerStart = offset
      if (type === 0x6d6f6f76) {
        if (headerStart === undefined || end - headerStart > 32_768) throw new Error('Unsupported MP4 header.')
        header = Array.from(bytes.subarray(headerStart, end))
        const track = box(view, 0x7472616b, offset + 8, end) // trak
        const media = box(view, 0x6d646961, ...track) // mdia
        const [mdhd] = box(view, 0x6d646864, ...media)
        scale = view.getUint32(mdhd + (view.getUint8(mdhd) === 1 ? 20 : 12))
      }
      if (type === 0x6d6f6f66) {
        if (decodeTime !== undefined) throw new Error('Unsupported MP4 append.')
        const track = box(view, 0x74726166, offset + 8, end) // traf
        const [tfdt] = box(view, 0x74666474, ...track)
        decodeTime = view.getUint8(tfdt) === 1 ? Number(view.getBigUint64(tfdt + 4)) : view.getUint32(tfdt + 4)
      }
      if (type === 0x6d646174) {
        media = true
        for (const fraction of [1 / 3, 2 / 3]) {
          const start = offset + Math.floor(size * fraction)
          if (start + 64 > end || samples.length >= 8) throw new Error('Unsupported MP4 append.')
          const sample = Array.from(bytes.subarray(start, start + 64))
          if (new Set(sample).size >= 24 && !samples.some(prior =>
            prior.every((value, index) => value === sample[index]))) samples.push(sample)
        }
      }
      offset = end
    }
    return { header, scale, decodeTime, media, samples }
  }

  function ranges(buffer: SourceBuffer): [number, number][] {
    const times = buffer.buffered
    return Array.from({ length: times.length }, (_, index) => [times.start(index), times.end(index)])
  }

  function extendedRange(before: [number, number][], after: [number, number][]) {
    const last = after.at(-1)
    if (!last || (after.length !== before.length && after.length !== before.length + 1)) return null
    for (let index = 0; index < after.length - 1; index++) {
      if (before[index]?.[0] !== after[index][0] || before[index]?.[1] !== after[index][1]) return null
    }
    if (after.length > before.length) return last
    const previous = before[before.length - 1]
    return last[0] === previous[0] && last[1] > previous[1] ? [previous[1], last[1]] : null
  }

  HTMLMediaElement.prototype.play = function (...args) {
    players.add(this)
    if (players.size > 12) players.delete(players.values().next().value!)
    return Reflect.apply(play, this, args)
  }

  URL.createObjectURL = function (object) {
    const url = create.call(this, object)
    if (object instanceof MediaSource) {
      const source: Source = { evidence: [] }
      mediaSources.set(object, source)
      sources.set(url, source)
      if (sources.size > 16) sources.delete(sources.keys().next().value!)
    }
    return url
  }

  MediaSource.prototype.addSourceBuffer = function (type) {
    const buffer = add.call(this, type)
    const source = mediaSources.get(this)
    if (source && /^audio\/mp4(?:;|$)/i.test(type)) {
      source.ambiguous = Boolean(source.buffer)
      source.buffer = buffer
      buffers.set(buffer, source)
    }
    return buffer
  }

  SourceBuffer.prototype.remove = function (start, end) {
    remove.call(this, start, end)
    const source = buffers.get(this)
    if (source) source.evidence = source.evidence.filter(item => item.end <= start || item.start >= end)
  }

  SourceBuffer.prototype.changeType = function (type) {
    changeType.call(this, type)
    const source = buffers.get(this)
    if (source) {
      source.evidence = []
      source.header = undefined
      source.scale = undefined
    }
  }

  SourceBuffer.prototype.appendBuffer = function (data) {
    const source = buffers.get(this)
    append.call(this, data)
    if (!source || source.ambiguous) return
    const listeners = new AbortController()
    try {
      const before = ranges(this)
      const { header, scale, decodeTime, media, samples } = inspectAppend(data)
      const timestampOffset = this.timestampOffset
      const segments = this.mode === 'segments'
      this.addEventListener('updateend', () => listeners.abort(), { once: true, signal: listeners.signal })
      this.addEventListener('update', event => {
        if (!event.isTrusted) return
        try {
          if (header) {
            source.header = header
            source.scale = scale
          }
          if (!media) return
          const interval = extendedRange(before, ranges(this))
          const start = decodeTime === undefined || !source.scale ? NaN : decodeTime / source.scale + timestampOffset
          if (!segments || !interval || !Number.isFinite(start) || Math.abs(start - interval[0]) > 0.05) {
            source.evidence = []
            return
          }
          if (start < interval[0]) source.evidence = source.evidence.filter(item => item.end <= start)
          if (samples.length >= 2) {
            source.evidence.push({ start: interval[0], end: interval[1], samples, header: source.header })
            if (source.evidence.length > 64) source.evidence.shift()
          }
        } catch {
          source.evidence = []
        }
      }, { signal: listeners.signal })
    } catch {
      source.evidence = []
      source.header = undefined
      source.scale = undefined
    }
  }

  Object.defineProperty(window, '__vkMusicReadSource', {
    value: () => {
      const active = [...players].filter(player => !player.paused && !player.ended)
      if (active.length !== 1 || active[0].seeking) return null
      const source = sources.get(active[0].currentSrc)
      if (!source?.buffer || source.ambiguous || source.buffer.updating) return null
      const time = active[0].currentTime
      if (!ranges(source.buffer).some(([start, end]) => start <= time && time < end)) return null
      const selection = source.evidence.filter(({ start, end }) => start <= time && time < end)
      if (selection.length !== 1) return null
      const current = selection[0]
      const adjacent = source.evidence.find(item => item.header === current.header && item.start === current.end) ??
        source.evidence.find(item => item.header === current.header && item.end === current.start)
      if (!adjacent) return null
      const { header } = current
      const samples = [current.samples[0], current.samples[1], adjacent.samples[0], adjacent.samples[1]]
      return {
        samples: samples.map(bytes => ({ bytes: bytes.slice(), header: header ? 0 : -1 })),
        headers: header ? [header.slice()] : [],
        duration: Number.isFinite(active[0].duration) ? active[0].duration : null,
      }
    },
  })
}

export function observeVkSource(): void {
  try {
    contextBridge.executeInMainWorld({ func: observeSource })
  } catch {
    // Keep normal site playback available if observation is unsupported.
  }
}

export function readVkSource(): unknown {
  try {
    return contextBridge.executeInMainWorld({
      func: () => (window as Window & { __vkMusicReadSource?: () => unknown }).__vkMusicReadSource?.(),
    })
  } catch {
    return null
  }
}
