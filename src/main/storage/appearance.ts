import { readFile } from 'node:fs/promises'
import { ipcMain } from 'electron'
import type { BrowserWindow } from 'electron'
import { appearanceChannel, parseTheme } from '../../shared/appearance'
import type { Theme } from '../../shared/appearance'
import { validateAppSender } from '../ipc/app-sender'
import { writeAtomicJson } from './atomic-json'

export function registerAppearance(window: BrowserWindow, rendererUrl: string, path: string) {
  let saved = readFile(path, 'utf8').then((value): Theme | undefined => parseTheme(JSON.parse(value))).catch(() => undefined)
  ipcMain.handle(appearanceChannel, async (event, ...args: unknown[]) => {
    validateAppSender(event, window, rendererUrl)
    if (args.length === 1 && args[0] === 'get') return saved

    const theme = args.length === 2 && (args[0] === 'set' || args[0] === 'migrate') && parseTheme(args[1])
    if (!theme) throw new Error('Invalid appearance settings.')
    const previousValue = saved
    const write = previousValue.then(async (previous) => {
      if (args[0] === 'migrate' && previous) return previous
      await writeAtomicJson(path, theme)
      return theme
    })
    saved = write.catch(() => previousValue)
    return write.catch(() => { throw new Error('Could not save appearance settings.') })
  })
  window.once('closed', () => ipcMain.removeHandler(appearanceChannel))
}
