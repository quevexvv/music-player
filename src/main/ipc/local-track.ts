import { dialog, ipcMain } from 'electron'
import type { BrowserWindow } from 'electron'
import { localTrackChannel } from '../../shared/local-track'
import type { LocalTrackRegistration } from '../library/local-track'
import { validateAppSender } from './app-sender'

export function registerLocalTrack(
  window: BrowserWindow, rendererUrl: string, tracks: LocalTrackRegistration, onSelect: () => void,
): void {
  let selecting = false
  ipcMain.handle(localTrackChannel, async (event, ...args: unknown[]) => {
    validateAppSender(event, window, rendererUrl)
    if (args.length !== 1) throw new Error('Invalid local audio command.')
    if (args[0] === 'current') return tracks.current()
    if (args[0] !== 'select' || selecting) throw new Error('Invalid local audio command.')

    selecting = true
    try {
      const result = await dialog.showOpenDialog(window, {
        title: 'Выбрать локальный трек',
        properties: ['openFile'],
        filters: [{ name: 'Аудио', extensions: ['m4a', 'mp3'] }],
      })
      if (result.canceled || !result.filePaths[0]) return tracks.current()
      const selected = await tracks.select(result.filePaths[0])
      if (selected?.url) onSelect()
      return selected
    } catch {
      throw new Error('Could not register the local audio file.')
    } finally {
      selecting = false
    }
  })
  window.once('closed', () => ipcMain.removeHandler(localTrackChannel))
}
