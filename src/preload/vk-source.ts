/// <reference lib="dom" />

import { contextBridge } from 'electron'

function observeSource() {
  interface Sample {
    bytes: number[]
    header: number
  }

  interface Source {
    samples: Sample[]
    headers: number[][]
    header: number
  }

  const sources = new Map<string, Source>()
  const buffers = new WeakMap<SourceBuffer, Source>()
  const players = new Set<HTMLMediaElement>()
  const play = HTMLMediaElement.prototype.play
  const create = URL.createObjectURL
  const add = MediaSource.prototype.addSourceBuffer
  const append = SourceBuffer.prototype.appendBuffer
  const mediaSources = new WeakMap<MediaSource, Source>()

  HTMLMediaElement.prototype.play = function (...args) {
    players.add(this)
    if (players.size > 12) players.delete(players.values().next().value!)
    return Reflect.apply(play, this, args)
  }

  URL.createObjectURL = function (object) {
    const url = create.call(this, object)
    if (object instanceof MediaSource) {
      const source = { samples: [], headers: [], header: -1 }
      mediaSources.set(object, source)
      sources.set(url, source)
      if (sources.size > 16) sources.delete(sources.keys().next().value!)
    }
    return url
  }

  MediaSource.prototype.addSourceBuffer = function (type) {
    const buffer = add.call(this, type)
    const source = mediaSources.get(this)
    if (source && /^audio\/mp4(?:;|$)/i.test(type)) buffers.set(buffer, source)
    return buffer
  }

  SourceBuffer.prototype.appendBuffer = function (data) {
    const source = buffers.get(this)
    if (source && source.samples.length < 8) {
      try {
        const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : new Uint8Array(data)
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        let headerStart: number | undefined
        for (let offset = 0; offset + 8 <= bytes.length;) {
          const size = view.getUint32(offset)
          const type = view.getUint32(offset + 4)
          const end = offset + size
          if (size < 8 || end > bytes.length) break
          if (type === 0x66747970) headerStart = offset
          if (type === 0x6d6f6f76) {
            source.header = -1
            if (headerStart !== undefined && end - headerStart <= 32_768 && source.headers.length < 8) {
              source.header = source.headers.push(Array.from(bytes.subarray(headerStart, end))) - 1
            }
          }
          if (type === 0x6d646174 && size >= 160) {
            const middle = offset + Math.floor(size / 2)
            const sample = Array.from(bytes.subarray(middle, middle + 64))
            if (new Set(sample).size >= 24 && !source.samples.some(({ bytes }) =>
              bytes.every((value, index) => value === sample[index]))) {
              source.samples.push({ bytes: sample, header: source.header })
            }
            break
          }
          offset = end
        }
      } catch {
        // Unsupported data stays with the site player.
      }
    }
    return append.call(this, data)
  }

  Object.defineProperty(window, '__vkMusicReadSource', {
    value: () => {
      const active = [...players].filter(player => !player.paused && !player.ended)
      if (active.length !== 1) return null
      const source = sources.get(active[0].currentSrc)
      return source && {
        samples: source.samples.map(sample => ({ bytes: sample.bytes.slice(), header: sample.header })),
        headers: source.headers.map(header => header.slice()),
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
  return contextBridge.executeInMainWorld({
    func: () => (window as Window & { __vkMusicReadSource?: () => unknown }).__vkMusicReadSource?.(),
  })
}
