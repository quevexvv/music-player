interface Box {
  type: string
  data: Buffer
  raw: Buffer
}

function* boxes(data: Buffer): Generator<Box> {
  for (let offset = 0; offset < data.length;) {
    const length = data.readUInt32BE(offset)
    if (length < 8 || length > data.length - offset) throw new Error('Unsupported MP4 box.')
    const raw = data.subarray(offset, offset + length)
    yield { type: raw.toString('latin1', 4, 8), data: raw.subarray(8), raw }
    offset += length
  }
}

function child(parent: Buffer, type: string): Buffer {
  let found: Buffer | undefined
  for (const box of boxes(parent)) {
    if (box.type !== type) continue
    if (found) throw new Error('Unsupported MP4 layout.')
    found = box.data
  }
  if (!found) throw new Error('Unsupported MP4 layout.')
  return found
}

function readFragment(fragment: Buffer, trackId: number, defaultDuration: number, defaultSize: number) {
  const track = child(fragment, 'traf')
  const header = child(track, 'tfhd')
  const flags = header.readUIntBE(1, 3)
  if (header[0] !== 0 || header.readUInt32BE(4) !== trackId || flags & ~0x02003a) {
    throw new Error('Unsupported MP4 fragment.')
  }
  let field = 8
  if (flags & 2) {
    if (header.readUInt32BE(field) !== 1) throw new Error('Unsupported MP4 sample description.')
    field += 4
  }
  if (flags & 8) {
    defaultDuration = header.readUInt32BE(field)
    field += 4
  }
  if (flags & 0x10) defaultSize = header.readUInt32BE(field)

  const time = child(track, 'tfdt')
  const start = time[0] === 1 ? Number(time.readBigUInt64BE(4)) : time.readUInt32BE(4)
  const run = child(track, 'trun')
  const runFlags = run.readUIntBE(1, 3)
  const count = run.readUInt32BE(4)
  // One movie-relative run whose samples fill the following mdat.
  if (!(runFlags & 1) || runFlags & ~0x0f05 || run.readInt32BE(8) !== fragment.length + 16 ||
    !count || count > 65_536 || !Number.isSafeInteger(start)) throw new Error('Invalid MP4 run.')

  let offset = 12 + (runFlags & 4 ? 4 : 0)
  const tail = (runFlags & 0x400 ? 4 : 0) + (runFlags & 0x800 ? 4 : 0)
  let duration = 0
  let size = 0
  for (let sample = 0; sample < count; sample++, offset += tail) {
    const sampleDuration = runFlags & 0x100 ? run.readUInt32BE(offset) : defaultDuration
    if (runFlags & 0x100) offset += 4
    const sampleSize = runFlags & 0x200 ? run.readUInt32BE(offset) : defaultSize
    if (runFlags & 0x200) offset += 4
    if (!sampleDuration || !sampleSize) throw new Error('Empty MP4 sample.')
    duration += sampleDuration
    size += sampleSize
  }
  if (offset !== run.length) throw new Error('Invalid MP4 sample table.')
  return { start, duration, size }
}

export function completeM4a(data: Buffer, expectedSeconds: number, initialization?: Buffer): Buffer | null {
  try {
    const output = data.toString('ascii', 4, 8) === 'ftyp' ? data : initialization && Buffer.concat([initialization, data])
    if (!output || output.toString('ascii', 4, 8) !== 'ftyp') return null
    const header = child(output, 'moov')
    const media = child(child(header, 'trak'), 'mdia')
    if (child(media, 'hdlr').toString('ascii', 8, 12) !== 'soun') return null
    const audioFormat = child(child(child(media, 'minf'), 'stbl'), 'stsd')
    if (audioFormat.readUInt32BE(4) !== 1 || audioFormat.toString('ascii', 12, 16) !== 'mp4a') return null
    const mediaHeader = child(media, 'mdhd')
    const scale = mediaHeader.readUInt32BE(mediaHeader[0] === 1 ? 20 : 12)
    if (!scale) return null
    const defaults = child(child(header, 'mvex'), 'trex')
    if (defaults.readUInt32BE(8) !== 1) return null
    const trackId = defaults.readUInt32BE(4)
    const defaultDuration = defaults.readUInt32BE(12)
    const defaultSize = defaults.readUInt32BE(16)
    let end = 0
    let expectedData = 0
    for (const box of boxes(output)) {
      if (expectedData) {
        if (box.type !== 'mdat' || box.data.length !== expectedData) return null
        expectedData = 0
      } else if (box.type === 'moof') {
        const { start, duration, size } = readFragment(box.data, trackId, defaultDuration, defaultSize)
        if (Math.abs(start - end) > scale / 20 || !duration) return null
        end = start + duration
        expectedData = size
      } else if (!['ftyp', 'moov', 'sidx', 'styp', 'free', 'mfra'].includes(box.type)) {
        return null
      }
    }
    return end > 0 && !expectedData && Math.abs(end / scale - expectedSeconds) < 0.5 ? output : null
  } catch {
    return null
  }
}

function makeBox(type: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(8 + data.length)
  header.write(type, 4, 4, 'latin1')
  return Buffer.concat([header, data])
}

function replaceBox(parent: Buffer, type: string, update: (data?: Buffer) => Buffer): Buffer {
  const result: Buffer[] = []
  let replaced = false
  for (const box of boxes(parent)) {
    if (result.length >= 16_384) throw new Error('Too many MP4 boxes.')
    if (box.type === type) {
      if (replaced) throw new Error('Ambiguous MP4 metadata.')
      result.push(makeBox(type, update(box.data)))
      replaced = true
    } else {
      result.push(box.raw)
    }
  }
  if (!replaced) result.push(makeBox(type, update()))
  return Buffer.concat(result)
}

function metadataItem(data: Buffer, type: number): Buffer {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(type)
  return makeBox('data', Buffer.concat([header, data]))
}

export function tagFragmentedM4a(
  audio: Buffer, tags: { title?: string; artist?: string; album?: string },
  artwork: { format: 'image/jpeg' | 'image/png'; data: Buffer } | null,
): Buffer {
  const entries = new Map<string, Buffer>()
  if (tags.title) entries.set('©nam', metadataItem(Buffer.from(tags.title), 1))
  if (tags.artist) entries.set('©ART', metadataItem(Buffer.from(tags.artist), 1))
  if (tags.album) entries.set('©alb', metadataItem(Buffer.from(tags.album), 1))
  if (artwork) entries.set('covr', metadataItem(artwork.data, artwork.format === 'image/jpeg' ? 13 : 14))

  const editMeta = (meta?: Buffer) => {
    const handler = Buffer.alloc(25)
    handler.write('mdir', 8)
    handler.write('appl', 12)
    if (meta && (meta.length < 4 || meta.readUInt32BE(0) !== 0)) throw new Error('Unsupported MP4 metadata.')
    let children = meta?.subarray(4) ?? makeBox('hdlr', handler)
    children = replaceBox(children, 'ilst', (list) => {
      const items: Buffer[] = []
      for (const item of boxes(list ?? Buffer.alloc(0))) {
        if (items.length >= 16_384) throw new Error('Too many MP4 metadata items.')
        if (!entries.has(item.type)) items.push(item.raw)
      }
      for (const [type, value] of entries) items.push(makeBox(type, value))
      return Buffer.concat(items)
    })
    return Buffer.concat([Buffer.alloc(4), children])
  }

  const output: Buffer[] = []
  let movie = false
  for (const box of boxes(audio)) {
    if (output.length >= 16_384) throw new Error('Too many MP4 boxes.')
    if (box.type === 'moov') {
      const directMeta = [...boxes(box.data)].some(item => item.type === 'meta')
      const updated = directMeta ? replaceBox(box.data, 'meta', editMeta)
        : replaceBox(box.data, 'udta', (udta = Buffer.alloc(0)) => replaceBox(udta, 'meta', editMeta))
      output.push(makeBox('moov', updated))
      movie = true
    } else if (box.type !== 'mfra' && (movie || box.type !== 'sidx')) {
      // Keep relative fragment offsets. Absolute mfra entries and any pre-moov index would be stale.
      output.push(box.raw)
    }
  }
  return Buffer.concat(output)
}
