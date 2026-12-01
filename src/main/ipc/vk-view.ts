import { ipcMain } from 'electron'
import type { BrowserWindow } from 'electron'
import { vkWindowStartChannel } from '../../shared/app-bridge'
import { vkPlayerDownloadChannel } from '../../shared/vk-view'
import type { VkView } from '../vk/view'
import { validateAppSender } from './app-sender'

export function registerVkView(window: BrowserWindow, rendererUrl: string, view: VkView): void {
  let starting: Promise<void> | undefined
  let saving = false

  ipcMain.handle(vkWindowStartChannel, (event, ...args: unknown[]) => {
    validateAppSender(event, window, rendererUrl)
    if (args.length) throw new Error('Invalid VK view command.')
    starting ??= view.start().finally(() => { starting = undefined })
    return starting
  })

  ipcMain.handle(vkPlayerDownloadChannel, async (event, ...args: unknown[]) => {
    if (args.length || !view.canDownloadFrom(event.sender, event.senderFrame) || saving) return 'unavailable'
    saving = true
    try {
      return await view.saveTrack()
    } catch {
      return 'failed'
    } finally {
      saving = false
    }
  })

  window.once('closed', () => {
    ipcMain.removeHandler(vkWindowStartChannel)
    ipcMain.removeHandler(vkPlayerDownloadChannel)
  })
}
