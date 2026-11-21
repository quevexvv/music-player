import { basename } from 'node:path'
import { dialog, ipcMain, shell } from 'electron'
import type { BrowserWindow } from 'electron'
import { libraryChannel } from '../../shared/library'
import type { LibraryCommand, TrackQuery } from '../../shared/library'
import type { LocalLibrary } from '../library/library'
import { validateAppSender } from './app-sender'

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid library command.')
  return value as Record<string, unknown>
}

function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)) {
    throw new Error('Invalid library identifier.')
  }
  return value
}

function text(value: unknown, limit: number): string {
  if (typeof value !== 'string' || value.length > limit || value.includes('\0')) throw new Error('Invalid library text.')
  return value.trim()
}

function name(value: unknown): string {
  const result = text(value, 100)
  if (!result) throw new Error('Empty playlist name.')
  return result
}

function query(value: unknown): TrackQuery {
  const input = record(value)
  return { search: text(input.search, 500), album: text(input.album, 500), playlist: input.playlist === '' ? '' : id(input.playlist) }
}

export function parseLibraryCommand(value: unknown): LibraryCommand {
  const input = record(value)
  switch (input.type) {
    case 'state': case 'queue': case 'add-folder': return { type: input.type }
    case 'scan': case 'cancel-scan': case 'remove-folder': return { type: input.type, id: id(input.id) }
    case 'page':
      if (typeof input.offset !== 'number' || !Number.isSafeInteger(input.offset) || input.offset < 0) break
      return { type: 'page', query: query(input.query), offset: input.offset }
    case 'trash-track': return { type: input.type, track: id(input.track) }
    case 'create-playlist': return { type: input.type, name: name(input.name) }
    case 'rename-playlist': return { type: input.type, id: id(input.id), name: name(input.name) }
    case 'add-track': case 'remove-track': return { type: input.type, id: id(input.id), track: id(input.track) }
    case 'move-track':
      if (input.delta !== -1 && input.delta !== 1) break
      return { type: input.type, id: id(input.id), track: id(input.track), delta: input.delta }
    case 'play': return { type: input.type, track: id(input.track), query: query(input.query) }
    case 'step':
      if (input.direction !== 'next' && input.direction !== 'previous' && input.direction !== 'ended') break
      return { type: input.type, track: id(input.track), direction: input.direction }
    case 'position':
      if (typeof input.seconds !== 'number' || !Number.isFinite(input.seconds) || input.seconds < 0 ||
        input.seconds > Number.MAX_SAFE_INTEGER) break
      return { type: input.type, track: id(input.track), seconds: input.seconds }
    case 'shuffle':
      if (typeof input.enabled !== 'boolean') break
      return { type: input.type, enabled: input.enabled }
    case 'repeat':
      if (input.mode !== 'off' && input.mode !== 'all' && input.mode !== 'one') break
      return { type: input.type, mode: input.mode }
  }
  throw new Error('Invalid library command.')
}

export function registerLibrary(window: BrowserWindow, rendererUrl: string, library: LocalLibrary) {
  let choosing = false
  ipcMain.handle(libraryChannel, async (event, ...args: unknown[]) => {
    validateAppSender(event, window, rendererUrl)
    if (args.length !== 1) throw new Error('Invalid library command.')
    const command = parseLibraryCommand(args[0])
    try {
      if (command.type === 'trash-track') {
        if (choosing) return
        choosing = true
        try {
          await library.trashTrack(command.track, async (path) => {
            const result = await dialog.showMessageBox(window, {
              type: 'warning', message: 'Переместить трек в корзину?',
              detail: basename(path), buttons: ['Отмена', 'В корзину'], defaultId: 0, cancelId: 0,
            })
            return result.response === 1
          }, (path) => shell.trashItem(path))
        } finally {
          choosing = false
        }
        return
      }
      if (command.type !== 'add-folder') return library.command(command)
      if (choosing) return
      choosing = true
      try {
        const selection = await dialog.showOpenDialog(window, { title: 'Добавить папку с музыкой', properties: ['openDirectory'] })
        if (!selection.canceled && selection.filePaths[0]) await library.addFolder(selection.filePaths[0])
      } finally {
        choosing = false
      }
    } catch {
      // Keep filesystem and database details out of renderer errors.
      throw new Error('Could not complete the library command.')
    }
  })
  window.once('closed', () => ipcMain.removeHandler(libraryChannel))
}
