import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { URL } from 'node:url'

// Synthetic noise encoded as fragmented AAC, including a short final fragment.
const fixture = readFileSync(new URL('../fixtures/fragmented-aac.mp4', import.meta.url))
const fragments = []
for (let offset = 0; offset < fixture.length;) {
  const size = fixture.readUInt32BE(offset)
  const type = fixture.toString('ascii', offset + 4, offset + 8)
  assert.ok(size >= 8 && offset + size <= fixture.length)
  if (type === 'ftyp' || type === 'moof') fragments.push([])
  if (type !== 'mfra') fragments.at(-1).push(fixture.subarray(offset, offset + size))
  offset += size
}
const [initialization, ...media] = fragments.map(boxes => Buffer.concat(boxes))

export async function checkVkSource(contents) {
  const cases = [
    ['segments', media],
    ['segments', [Buffer.concat(media)]],
    ['segments', [media[0], initialization, ...media.slice(1)]],
    ['segments', [media.at(-1), ...media.slice(0, -1)]],
    ['sequence', media],
    ['segments', [Buffer.concat(media)], 0.9],
  ]
  for (const [mode, appends, end] of cases) {
    const parts = [initialization, ...appends].map(bytes => bytes.toString('base64'))
    const snapshot = await contents.executeJavaScript(`
      (async () => {
        const audio = document.createElement('audio')
        const source = new MediaSource()
        const url = URL.createObjectURL(source)
        try {
          const opened = new Promise(resolve => source.addEventListener('sourceopen', resolve, { once: true }))
          audio.src = url
          await opened
          const buffer = source.addSourceBuffer('audio/mp4; codecs="mp4a.40.2"')
          buffer.mode = ${JSON.stringify(mode)}
          if (${JSON.stringify(end ?? null)} !== null) buffer.appendWindowEnd = ${JSON.stringify(end ?? null)}
          for (const part of ${JSON.stringify(parts)}) {
            const updated = new Promise((resolve, reject) => {
              buffer.addEventListener('updateend', resolve, { once: true })
              buffer.addEventListener('error', () => reject(new Error('Could not append test audio')), { once: true })
            })
            buffer.appendBuffer(Uint8Array.from(atob(part), char => char.charCodeAt(0)))
            await updated
          }
          source.endOfStream()
          await audio.play()
          return window.__vkMusicReadSource()
        } finally {
          audio.pause()
          audio.removeAttribute('src')
          audio.load()
          URL.revokeObjectURL(url)
        }
      })()
    `, true)
    assert.equal(snapshot?.samples?.length, 4, `${mode} / ${end ?? 'unclipped'}: ${JSON.stringify(snapshot)}`)
    assert.ok(snapshot.samples.every(({ bytes }) => fixture.includes(Buffer.from(bytes))))
  }
}
