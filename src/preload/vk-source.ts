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
    rejectedAppend?: 'append-layout' | 'append-range' | 'append-timing'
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
    const fragments: { decodeTime: number, samples: number[][] }[] = []
    let header: number[] | undefined
    let headerStart: number | undefined
    let scale: number | undefined
    let decodeTime: number | undefined
    for (let offset = 0; offset < bytes.length;) {
      const size = view.getUint32(offset)
      const type = view.getUint32(offset + 4)
      const end = offset + size
      if (size < 8 || end > bytes.length) throw new Error('Unsupported MP4 box.')
      if (type === 0x66747970) {
        if (headerStart !== undefined || decodeTime !== undefined || fragments.length) {
          throw new Error('Unsupported MP4 header order.')
        }
        headerStart = offset
      }
      if (type === 0x6d6f6f76) {
        if (headerStart === undefined || header || fragments.length || decodeTime !== undefined ||
          end - headerStart > 32_768) throw new Error('Unsupported MP4 header.')
        header = Array.from(bytes.subarray(headerStart, end))
        const track = box(view, 0x7472616b, offset + 8, end) // trak
        const media = box(view, 0x6d646961, ...track) // mdia
        const [mdhd] = box(view, 0x6d646864, ...media)
        scale = view.getUint32(mdhd + (view.getUint8(mdhd) === 1 ? 20 : 12))
      }
      if (type === 0x6d6f6f66) {
        if (decodeTime !== undefined || fragments.length >= 64) throw new Error('Unsupported MP4 append.')
        const track = box(view, 0x74726166, offset + 8, end) // traf
        const [tfdt] = box(view, 0x74666474, ...track)
        decodeTime = view.getUint8(tfdt) === 1 ? Number(view.getBigUint64(tfdt + 4)) : view.getUint32(tfdt + 4)
      }
      if (type === 0x6d646174) {
        if (decodeTime === undefined) throw new Error('Missing MP4 decode time.')
        const samples: { start: number; bytes: number[] }[] = []
        const first = offset + 8
        const last = end - 64
        const positions = last - first < 128 ? [0, 1] : [1 / 3, 2 / 3, 0, 1, 1 / 2]
        for (const fraction of positions) {
          if (last < first || samples.length === 2) break
          const start = first + Math.floor((last - first) * fraction)
          if (samples.some(sample => Math.abs(sample.start - start) < 64)) continue
          const fingerprint = Array.from(bytes.subarray(start, start + 64))
          if (new Set(fingerprint).size >= 24 && !samples.some(sample =>
            sample.bytes.every((value, index) => value === fingerprint[index]))) samples.push({ start, bytes: fingerprint })
        }
        fragments.push({ decodeTime, samples: samples.map(sample => sample.bytes) })
        decodeTime = undefined
      }
      offset = end
    }
    if (decodeTime !== undefined) throw new Error('Missing MP4 fragment data.')
    return { header, scale, fragments }
  }

  function ranges(buffer: SourceBuffer): [number, number][] {
    const times = buffer.buffered
    return Array.from({ length: times.length }, (_, index) => [times.start(index), times.end(index)])
  }

  function extendedRange(before: [number, number][], after: [number, number][], start: number) {
    const uncovered: [number, number][] = []
    for (const [first, end] of after) {
      let cursor = first
      for (const [oldFirst, oldEnd] of before) {
        if (oldEnd <= cursor) continue
        if (oldFirst >= end) break
        if (oldFirst > cursor) uncovered.push([cursor, oldFirst])
        cursor = Math.max(cursor, oldEnd)
      }
      if (end > cursor) uncovered.push([cursor, end])
    }
    const matches = uncovered.filter(([first, end]) => Math.abs(first - start) <= 0.05 && start < end)
    return matches.length === 1 ? matches[0] : undefined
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
      const { header, scale, fragments } = inspectAppend(data)
      const timestampOffset = this.timestampOffset
      const windowStart = this.appendWindowStart
      const segments = this.mode === 'segments'
      this.addEventListener('updateend', () => listeners.abort(), { once: true, signal: listeners.signal })
      this.addEventListener('update', event => {
        if (!event.isTrusted) return
        try {
          if (header) {
            if (source.header?.length !== header.length ||
              !header.every((value, index) => value === source.header?.[index])) source.header = header
            source.scale = scale
          }
          if (!fragments.length) return
          const timescale = source.scale
          if (!timescale) {
            source.rejectedAppend = 'append-layout'
            source.evidence = []
            return
          }
          // The browser may adjust timestampOffset while appending in sequence mode.
          const offset = segments ? timestampOffset : this.timestampOffset
          const starts = fragments.map(({ decodeTime }) => decodeTime / timescale + offset)
          const firstStart = starts[0]
          const interval = extendedRange(before, ranges(this), Math.max(firstStart, windowStart))
          if (!interval) {
            source.rejectedAppend = 'append-range'
            source.evidence = []
            return
          }
          if (starts.some((start, index) => !Number.isFinite(start) || (index > 0 && start <= starts[index - 1]))) {
            source.rejectedAppend = 'append-timing'
            source.evidence = []
            return
          }
          if (firstStart < interval[0] - 0.000001) {
            source.evidence = source.evidence.filter(item => item.end <= firstStart)
          }
          source.rejectedAppend = undefined
          fragments.forEach(({ samples }, index) => {
            if (samples.length < 2) return
            // A single append can also include fragments clipped out by the browser's append window.
            const start = index === 0 ? interval[0] : Math.max(interval[0], starts[index])
            const end = Math.min(interval[1], starts[index + 1] ?? interval[1])
            if (end > start) source.evidence.push({ start, end, samples, header: source.header })
          })
          if (source.evidence.length > 256) source.evidence = source.evidence.slice(-256)
        } catch {
          source.rejectedAppend = 'append-layout'
          source.evidence = []
        }
      }, { signal: listeners.signal })
    } catch {
      source.rejectedAppend = 'append-layout'
      source.evidence = []
      source.header = undefined
      source.scale = undefined
    }
  }

  function playerArtwork(title: string, artist: string): string[] {
    const urls: string[] = []
    const names = [title, artist].map(text => text.replace(/\s+/g, ' ').trim().toLocaleLowerCase('ru'))
    if (names.some(name => !name)) return urls
    const known = document.querySelectorAll(
      '.audio_page_player, .audio_page_player2, .top_audio_player, [data-testid="AudioPagePlayer"], [data-testid="TopAudioPlayer"]',
    )
    const candidates = document.querySelectorAll(
      '[class*="player" i], [data-testid*="player" i], [id*="player" i]',
    )
    for (const player of new Set([...known, ...Array.from(candidates).slice(0, 96)])) {
      const text = player.textContent?.replace(/\s+/g, ' ').toLocaleLowerCase('ru')
      if (!player.getClientRects().length || !text || text.length > 1000 || names.some(name => !text.includes(name))) continue
      const covers = player.querySelectorAll<HTMLElement>(
        'img, [class*="cover" i], [data-testid*="cover" i], [class*="thumb" i], [data-testid*="artwork" i]',
      )
      // An unlabelled player root needs one suitable thumbnail to avoid picking a list or avatar.
      const visible = Array.from(covers).filter((cover) => {
        const { width, height } = cover.getBoundingClientRect()
        return width >= 16 && height >= 16 && width <= 256 && height <= 256 && width / height >= 0.8 && width / height <= 1.25
      })
      const scoped = new Set<string>()
      for (const cover of visible.slice(0, 16)) {
        const image = cover instanceof HTMLImageElement ? cover : cover.querySelector('img')
        const background = /^url\(["']?(.*?)["']?\)$/.exec(getComputedStyle(cover).backgroundImage)?.[1]
        const url = image?.currentSrc || background
        if (url) scoped.add(url)
      }
      if (scoped.size === 1) {
        const url = scoped.values().next().value
        if (url && !urls.includes(url)) urls.push(url)
      }
      if (urls.length >= 4) return urls
    }
    return urls
  }

  function readMediaMetadata() {
    try {
      const session = navigator.mediaSession?.metadata
      if (!session) return
      const artwork = session.artwork.slice(0, 4).map(({ src }) => src)
      if (artwork.length < 4) artwork.push(...playerArtwork(session.title, session.artist))
      let dataBudget = 2_800_000
      const urls = [...new Set(artwork)].filter(src => {
        if (!src.startsWith('data:')) return src.length <= 4096
        if (src.length > dataBudget) return false
        dataBudget -= src.length
        return true
      })
      return { title: session.title.slice(0, 512), artist: session.artist.slice(0, 512), artwork: urls.slice(0, 4) }
    } catch {
      // Metadata is optional and cannot prevent capture of the audio source.
    }
  }

  Object.defineProperty(window, '__vkMusicReadSource', {
    value: () => {
      const active = [...players].filter(player => !player.paused && !player.ended)
      if (!active.length) return 'no-player'
      if (active.length > 1) return 'multiple-players'
      if (active[0].seeking) return 'seeking'
      const player = active[0]
      const source = sources.get(player.currentSrc)
      if (!source?.buffer) {
        if (source) return 'mse-without-mp4'
        if (player.srcObject) return 'src-object'
        const url = URL.parse(player.currentSrc)
        if (player instanceof HTMLAudioElement && url?.protocol === 'https:') return {
          directUrl: url.href, metadata: readMediaMetadata(),
          duration: Number.isFinite(player.duration) ? player.duration : null,
        }
        if (url?.protocol === 'blob:') return 'untracked-blob'
        return 'no-source-buffer'
      }
      if (source.ambiguous) return 'ambiguous-buffer'
      if (source.buffer.updating) return 'buffer-updating'
      const time = active[0].currentTime
      const buffered = ranges(source.buffer)
      if (!buffered.some(([start, end]) => start <= time && time < end)) return 'outside-buffer'
      const selection = source.evidence.filter(({ start, end }) => start <= time && time < end)
      if (selection.length !== 1) return {
        failure: source.rejectedAppend ?? 'no-fragment-evidence',
        fragments: source.evidence.length, matches: selection.length, ranges: buffered.length,
      }
      const current = selection[0]
      const adjacent = source.evidence.find(item => item.header === current.header && item.start === current.end) ??
        source.evidence.find(item => item.header === current.header && item.end === current.start)
      if (!adjacent) return 'no-adjacent-fragment'
      const { header } = current
      const samples = [current.samples[0], current.samples[1], adjacent.samples[0], adjacent.samples[1]]
      return {
        samples: samples.map(bytes => ({ bytes: bytes.slice(), header: header ? 0 : -1 })),
        headers: header ? [header.slice()] : [],
        metadata: readMediaMetadata(),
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
    }) ?? 'observer-missing'
  } catch {
    return 'observer-error'
  }
}
