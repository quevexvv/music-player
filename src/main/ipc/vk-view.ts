import { app, ipcMain } from 'electron'
import type { BrowserWindow } from 'electron'
import { isVkCollectionTarget } from '../../shared/vk-collections'
import { vkMusicCommands } from '../../shared/vk-music'
import { isVkTrackKey, vkAddTrackChannel, vkCollectionsChannel, vkMusicChannel, vkSaveChannel, vkViewChannel, vkViewCommands } from '../../shared/vk-view'
import type { VkViewCommand } from '../../shared/vk-view'
import type { VkView } from '../vk/view'
import { PlaybackCoordinator } from '../playback/coordinator'
import { stopLocalPlayback } from '../playback/local'
import { validateAppSender } from './app-sender'

export function registerVkView(window: BrowserWindow, rendererUrl: string, view: VkView): void {
  const playback = new PlaybackCoordinator({
    local: {
      stop: (signal, deadline) => stopLocalPlayback(window.webContents, signal, deadline),
      enable: () => window.webContents.setAudioMuted(false),
    },
    online: {
      stop: () => view.setPlaybackEnabled(false),
      enable: () => view.setPlaybackEnabled(true),
    },
  })
  let clearingSession = false
  let logoutRequired = false
  let saving = false
  let adding = false

  ipcMain.handle(vkViewChannel, async (event, ...args: unknown[]) => {
    validateAppSender(event, window, rendererUrl)
    if (args.length !== 1 || !vkViewCommands.some((command) => command === args[0])) {
      throw new Error('Invalid VK view command.')
    }
    const command = args[0] as VkViewCommand
    if (command === 'status') return view.status()
    if (command === 'view-state') return view.state()
    if (command === 'diagnostics') return { appVersion: app.getVersion(), electronVersion: process.versions.electron }
    if (command === 'show' || command === 'hide') return view.setVisible(command === 'show')
    if (clearingSession || (logoutRequired && command !== 'logout' && command !== 'close' && command !== 'use-local-audio')) {
      throw new Error('VK view is unavailable.')
    }

    if (command === 'logout') clearingSession = true
    try {
      if (command === 'open') return await playback.run('online', () => view.open())
      if (command === 'retry') return await view.retry()
      if (command === 'use-native-view' || command === 'use-integrated-view') {
        return view.setNativeMode(command === 'use-native-view')
      }
      if (command === 'use-vk-audio') return await playback.run('online', () => {})
      if (command === 'use-local-audio') return await playback.run('local', () => {})
      if (command === 'close') return await playback.run('local', () => view.close())
      const result = await playback.run('local', () => view.logout())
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
    validateAppSender(event, window, rendererUrl)
    const command = vkMusicCommands.find((candidate) => candidate === args[0])
    if (args.length !== 1 || !command || clearingSession || logoutRequired) {
      throw new Error('Invalid or unavailable VK music command.')
    }
    return view.music(command)
  })

  ipcMain.handle(vkSaveChannel, async (event, ...args: unknown[]) => {
    validateAppSender(event, window, rendererUrl)
    if (args.length || saving || clearingSession || logoutRequired) return 'unavailable'
    saving = true
    try {
      return await view.saveTrack()
    } catch {
      return 'failed'
    } finally {
      saving = false
    }
  })

  ipcMain.handle(vkCollectionsChannel, (event, ...args: unknown[]) => {
    validateAppSender(event, window, rendererUrl)
    if (args.length !== 1 || !isVkCollectionTarget(args[0]) || clearingSession || logoutRequired) return 'unavailable'
    return view.openCollection(args[0])
  })

  ipcMain.handle(vkAddTrackChannel, async (event, ...args: unknown[]) => {
    validateAppSender(event, window, rendererUrl)
    if (args.length === 1 && args[0] === 'status') {
      return clearingSession || logoutRequired ? undefined : view.trackMembership()
    }
    const trackKey = args.length === 2 && args[0] === 'remove' && isVkTrackKey(args[1]) ? args[1] : undefined
    if ((args.length && !trackKey) || adding || clearingSession || logoutRequired) return 'unavailable'
    adding = true
    try {
      return await view.changeTrackMembership(trackKey)
    } finally {
      adding = false
    }
  })

  window.once('closed', () => {
    ipcMain.removeHandler(vkViewChannel)
    ipcMain.removeHandler(vkMusicChannel)
    ipcMain.removeHandler(vkCollectionsChannel)
    ipcMain.removeHandler(vkSaveChannel)
    ipcMain.removeHandler(vkAddTrackChannel)
  })
}
