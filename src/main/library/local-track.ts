import { randomUUID } from 'node:crypto'
import { readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute } from 'node:path'
import { localAudioScheme } from '../../shared/local-track'
import type { LocalTrack } from '../../shared/local-track'

interface RegisteredTrack {
  id: string
  path: string
  directory: string
}

export async function resolveLocalTrack(path: string, directory: string): Promise<string | null> {
  if (!isAbsolute(path) || !isAbsolute(directory) || dirname(path) !== directory ||
    !['.m4a', '.mp3'].includes(extname(path).toLowerCase())) {
    return null
  }
  try {
    const resolved = await realpath(path)
    return resolved === path && (await stat(resolved)).isFile() ? resolved : null
  } catch {
    return null
  }
}

export class LocalTrackRegistration {
  private readonly loaded: Promise<RegisteredTrack | null>
  private selected?: RegisteredTrack

  constructor(private readonly settingsFile: string) {
    this.loaded = this.readRegistration()
  }

  async current(): Promise<LocalTrack | null> {
    const record = this.selected ?? await this.loaded
    if (!record) return null
    const path = await resolveLocalTrack(record.path, record.directory)
    return {
      name: basename(record.path),
      url: path ? `${localAudioScheme}://library/track/${record.id}` : null,
    }
  }

  async select(path: string): Promise<LocalTrack | null> {
    await this.loaded
    const directory = await realpath(dirname(path))
    path = await realpath(path)
    if (!await resolveLocalTrack(path, directory)) throw new Error('The selected audio file is unavailable.')

    const record = { id: randomUUID(), path, directory }
    const pending = `${this.settingsFile}.${record.id}.tmp`
    await writeFile(pending, JSON.stringify(record), { flag: 'wx', mode: 0o600 })
    try {
      await rename(pending, this.settingsFile)
    } catch (error) {
      await unlink(pending).catch(() => {})
      throw error
    }
    this.selected = record
    return this.current()
  }

  async resolve(id: string): Promise<string | null> {
    const record = this.selected ?? await this.loaded
    return record?.id === id ? resolveLocalTrack(record.path, record.directory) : null
  }

  private async readRegistration(): Promise<RegisteredTrack | null> {
    try {
      const record: Partial<RegisteredTrack> = JSON.parse(await readFile(this.settingsFile, 'utf8'))
      return record && typeof record.id === 'string' && /^[0-9a-f-]{36}$/.test(record.id) &&
        typeof record.path === 'string' && typeof record.directory === 'string' ? record as RegisteredTrack : null
    } catch {
      return null
    }
  }
}
