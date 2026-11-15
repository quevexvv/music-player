interface Box {
  type: string
  data: Buffer
}

function* boxes(data: Buffer): Generator<Box> {
  for (let offset = 0; offset < data.length;) {
    const length = data.readUInt32BE(offset)
    if (length < 8 || length > data.length - offset) throw new Error('Unsupported MP4 box.')
    yield { type: data.toString('ascii', offset + 4, offset + 8), data: data.subarray(offset + 8, offset + length) }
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

function fragmentDuration(fragment: Buffer, trackId: number, defaultDuration: number): [number, number] {
  const track = child(fragment, 'traf')
  const header = child(track, 'tfhd')
  const flags = header.readUIntBE(1, 3)
  if (header.readUInt32BE(4) !== trackId || flags & 1) throw new Error('Unsupported MP4 fragment.')
  if (flags & 8) defaultDuration = header.readUInt32BE(flags & 2 ? 12 : 8)

  const time = child(track, 'tfdt')
  const start = time[0] === 1 ? Number(time.readBigUInt64BE(4)) : time.readUInt32BE(4)
  const run = child(track, 'trun')
  const runFlags = run.readUIntBE(1, 3)
  const count = run.readUInt32BE(4)
  if (!count || count > 65_536 || !Number.isSafeInteger(start)) throw new Error('Invalid MP4 fragment time.')
  if (!(runFlags & 0x100)) return [start, defaultDuration * count]

  let offset = 8 + (runFlags & 1 ? 4 : 0) + (runFlags & 4 ? 4 : 0)
  const stride = 4 + (runFlags & 0x200 ? 4 : 0) + (runFlags & 0x400 ? 4 : 0) + (runFlags & 0x800 ? 4 : 0)
  let duration = 0
  for (let sample = 0; sample < count; sample++, offset += stride) duration += run.readUInt32BE(offset)
  return [start, duration]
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
    const trackId = defaults.readUInt32BE(4)
    const defaultDuration = defaults.readUInt32BE(12)
    let end = 0
    let waitingForData = false
    for (const box of boxes(output)) {
      if (waitingForData) {
        if (box.type !== 'mdat' || !box.data.length) return null
        waitingForData = false
      } else if (box.type === 'moof') {
        const [start, duration] = fragmentDuration(box.data, trackId, defaultDuration)
        if (Math.abs(start - end) > scale / 20 || !duration) return null
        end = start + duration
        waitingForData = true
      } else if (!['ftyp', 'moov', 'sidx', 'styp', 'free', 'mfra'].includes(box.type)) {
        return null
      }
    }
    return end > 0 && !waitingForData && Math.abs(end / scale - expectedSeconds) < 0.5 ? output : null
  } catch {
    return null
  }
}
