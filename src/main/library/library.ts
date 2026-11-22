import { watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { LibraryCommand } from '../../shared/library'
import { LibraryDatabase } from '../storage/library-db'
import type { FolderRecord } from '../storage/library-db'
import { insideRoot, openAudioFile, scanFolder } from './scan'

export class LocalLibrary {
  readonly database: LibraryDatabase
  readonly artworkPath: string
  private readonly scans = new Map<string, AbortController>()
  private readonly deleting = new Set<string>()
  private readonly failed = new Set<string>()
  private readonly watchers = new Map<string, FSWatcher>()
  private readonly pending = new Map<string, NodeJS.Timeout>()
  private readonly refresh: NodeJS.Timeout
  private closed = false

  constructor(path: string, private readonly notify: () => void) {
    this.database = new LibraryDatabase(join(path, 'library.sqlite'))
    this.artworkPath = join(path, 'artwork')
    this.refresh = setInterval(() => this.scanAll(), 120_000)
    this.refresh.unref()
    this.scanAll()
  }

  private scanAll() {
    for (const folder of this.database.folders()) this.schedule(folder.id, 0)
  }

  private schedule(id: string, delay = 600) {
    clearTimeout(this.pending.get(id))
    if (this.closed) return
    this.pending.set(id, setTimeout(() => {
      this.pending.delete(id)
      if (this.scans.size) {
        this.schedule(id)
      } else {
        this.scan(id)
      }
    }, delay))
  }

  private watchFolder({ id, path }: FolderRecord) {
    if (this.watchers.has(id)) return
    try {
      const watcher = watch(path, { recursive: true, persistent: false }, () => this.schedule(id))
      watcher.on('error', () => {
        watcher.close()
        this.watchers.delete(id)
        this.schedule(id)
      })
      this.watchers.set(id, watcher)
    } catch {
      // Periodic reconciliation also covers unwatchable and detached folders.
    }
  }

  async addFolder(selected: string) {
    const path = await realpath(selected)
    const info = await stat(path)
    if (this.closed || !info.isDirectory()) return
    if (this.database.folders().some((folder) => relative(folder.path, path) === '' ||
        insideRoot(folder.path, path) || insideRoot(path, folder.path))) throw new Error('Folder already indexed.')
    this.scan(this.database.addFolder(path))
    this.notify()
  }

  private scan(id: string) {
    if (this.closed || this.scans.has(id)) return
    if (this.deleting.has(id)) return this.schedule(id)
    if (this.scans.size) return this.schedule(id)
    const folder = this.database.folders().find((entry) => entry.id === id)
    if (!folder) return
    const controller = new AbortController()
    this.scans.set(id, controller)
    if (!folder.unavailable) this.watchFolder(folder)
    this.notify()
    void scanFolder(folder.path, this.database.indexed(id), this.artworkPath, controller.signal).then((result) => {
      if (controller.signal.aborted) return
      this.database.applyScan(id, result.tracks, result.unavailable, result.errors)
      this.failed.delete(id)
      if (result.unavailable) {
        this.watchers.get(id)?.close()
        this.watchers.delete(id)
      } else {
        this.watchFolder(folder)
      }
    }).catch(() => {
      if (!controller.signal.aborted) {
        this.failed.add(id)
        console.error('Could not update the library index.')
      }
    }).finally(() => {
      this.scans.delete(id)
      if (!this.closed) this.notify()
    }).catch(() => console.error('Could not update the library index.'))
  }

  private cancel(id: string) {
    this.scans.get(id)?.abort()
    clearTimeout(this.pending.get(id))
    this.pending.delete(id)
  }

  async open(id: string) {
    const track = this.database.location(id)
    if (!track) return null
    const opened = await openAudioFile(track.path, track.root)
    if (!this.closed && !opened) {
      const folder = this.database.folders().find((entry) => entry.path === track.root)
      if (folder) this.schedule(folder.id)
    }
    return opened
  }

  async trashTrack(trackId: string, confirm: (file: string) => Promise<boolean>, trash: (file: string) => Promise<void>) {
    const original = this.database.location(trackId)
    if (!original) throw new Error('Track is unavailable.')
    const { path, root, folderId } = original
    const opened = await openAudioFile(path, root)
    if (!opened) {
      this.schedule(folderId, 0)
      throw new Error('Track is unavailable.')
    }
    const fingerprint = await opened.file.stat().finally(() => opened.file.close())
    if (!await confirm(path) || this.closed) return

    const current = this.database.location(trackId)
    if (current?.path !== path || current.folderId !== folderId) throw new Error('Track changed.')
    this.deleting.add(folderId)
    this.cancel(folderId)
    try {
      const verified = await openAudioFile(path, root, fingerprint)
      if (!verified) throw new Error('Track changed.')
      await verified.file.close()
      if (this.closed || this.database.location(trackId)?.folderId !== folderId) throw new Error('Track changed.')
      await trash(path)
      if (!this.closed) {
        this.database.markUnavailable(trackId)
        this.notify()
      }
    } finally {
      this.deleting.delete(folderId)
      this.schedule(folderId, 0)
    }
  }

  command(command: Exclude<LibraryCommand, { type: 'add-folder' | 'trash-track' }>) {
    const database = this.database
    switch (command.type) {
      case 'state': return database.state(new Set(this.scans.keys()), this.failed)
      case 'scan': return this.scan(command.id)
      case 'cancel-scan': return this.cancel(command.id)
      case 'remove-folder':
        this.cancel(command.id)
        this.watchers.get(command.id)?.close()
        this.watchers.delete(command.id)
        this.failed.delete(command.id)
        database.removeFolder(command.id)
        this.notify()
        return
      case 'page': return database.page(command.query, command.offset)
      case 'create-playlist': return database.createPlaylist(command.name)
      case 'rename-playlist': return database.renamePlaylist(command.id, command.name)
      case 'add-track': return database.addTrack(command.id, command.track)
      case 'remove-track': return database.removeTrack(command.id, command.track)
      case 'move-track': return database.moveTrack(command.id, command.track, command.delta)
      case 'queue': return database.queue()
      case 'play': return database.play(command.track, command.query)
      case 'step': return database.step(command.direction, command.track)
      case 'position': return database.position(command.track, command.seconds)
      case 'shuffle': return database.shuffle(command.enabled)
      case 'repeat': return database.repeat(command.mode)
    }
  }

  close() {
    this.closed = true
    clearInterval(this.refresh)
    for (const id of [...this.pending.keys(), ...this.scans.keys()]) this.cancel(id)
    for (const watcher of this.watchers.values()) watcher.close()
    this.database.close()
  }
}
