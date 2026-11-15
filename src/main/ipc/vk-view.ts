import { ipcMain } from 'electron'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { vkMusicCommands } from '../../shared/vk-music'
import { vkMusicChannel, vkViewChannel, vkViewCommands } from '../../shared/vk-view'
import type { VkViewCommand } from '../../shared/vk-view'
import type { VkView } from '../vk/view'

export function registerVkView(window: BrowserWindow, rendererUrl: string, view: VkView): void {
  let clearingSession = false
  let logoutRequired = false

  function validateSender(event: IpcMainInvokeEvent): void {
    const frame = event.senderFrame
    if (event.sender !== window.webContents ||
      !frame || frame !== window.webContents.mainFrame || frame.url !== rendererUrl) {
      throw new Error('Invalid VK command sender.')
    }
  }

  ipcMain.handle(vkViewChannel, async (event, ...args: unknown[]) => {
    validateSender(event)
    if (args.length !== 1 || !vkViewCommands.some((command) => command === args[0])) {
      throw new Error('Invalid VK view command.')
    }
    const command = args[0] as VkViewCommand
    if (command === 'status') return view.status()
    if (clearingSession || (logoutRequired && command === 'open')) {
      throw new Error('VK view is unavailable.')
    }

    if (command === 'logout') clearingSession = true
    try {
      const result = await view[command]()
      if (command === 'logout') logoutRequired = false
      return result
    } catch {
      if (command === 'logout') logoutRequired = true
      throw new Error('VK view command failed.')
    } finally {
      if (command === 'logout') clearingSession = false
    }
  })

  ipcMain.handle(vkMusicChannel, async (event, ...args: unknown[]) => {
    validateSender(event)
    const command = vkMusicCommands.find((candidate) => candidate === args[0])
    if (args.length !== 1 || !command || clearingSession || logoutRequired) {
      throw new Error('Invalid or unavailable VK music command.')
    }
    return view.music(command)
  })

  window.once('closed', () => {
    ipcMain.removeHandler(vkViewChannel)
    ipcMain.removeHandler(vkMusicChannel)
  })
}
