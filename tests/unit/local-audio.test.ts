import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { LocalTrackRegistration, resolveLocalTrack } from '../../src/main/library/local-track'
import { parseByteRange } from '../../src/main/protocols/local-audio'

test('serves only valid single byte ranges', () => {
  expect(parseByteRange('bytes=5-9', 10)).toEqual({ start: 5, end: 9 })
  expect(parseByteRange('bytes=5-', 10)).toEqual({ start: 5, end: 9 })
  expect(parseByteRange('bytes=-2', 10)).toEqual({ start: 8, end: 9 })
  expect(parseByteRange('bytes=10-', 10)).toBeNull()
  expect(parseByteRange('bytes=0-1,5-6', 10)).toBeNull()
})

test('keeps the registered ID across restarts and rejects unavailable files', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'local-audio-test-'))
  try {
    const root = await realpath(fixture)
    const allowed = join(root, 'allowed')
    await mkdir(allowed)
    const audio = join(allowed, 'sample.m4a')
    const outside = join(root, 'outside.m4a')
    const registration = join(root, 'track.json')
    await writeFile(audio, 'synthetic data')
    await writeFile(outside, 'synthetic data')
    const track = await new LocalTrackRegistration(registration).select(audio)
    expect(track?.url).toMatch(/^vk-local-audio:\/\/library\/track\//)
    const id = track?.url?.split('/').at(-1) ?? ''
    const restarted = new LocalTrackRegistration(registration)
    expect(await restarted.resolve(id)).toBe(audio)
    expect(await restarted.resolve('unknown')).toBeNull()
    expect(await resolveLocalTrack(outside, allowed)).toBeNull()
    if (process.platform === 'linux') {
      const alias = join(allowed, 'alias.m4a')
      await symlink(outside, alias)
      expect(await resolveLocalTrack(alias, allowed)).toBeNull()
    }
    await rm(audio)
    expect(await restarted.resolve(id)).toBeNull()
    expect(await restarted.current()).toEqual({ name: 'sample.m4a', url: null })
  } finally {
    await rm(fixture, { force: true, recursive: true })
  }
})
