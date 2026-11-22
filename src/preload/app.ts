import { contextBridge, ipcRenderer } from 'electron'
import { appearanceChannel } from '../shared/appearance'
import { libraryChangedChannel, libraryChannel } from '../shared/library'
import { localTrackChannel } from '../shared/local-track'
import type { VkMusicResult } from '../shared/vk-music'
import { vkAddTrackChannel, vkCollectionsChannel, vkMusicChangedChannel, vkMusicChannel, vkSaveChannel, vkViewChannel } from '../shared/vk-view'
import { stopLocalPlaybackChannel } from '../shared/app-bridge'
import type { AppBridge } from '../shared/app-bridge'

let stopLocalPlayback: (() => boolean) | undefined
if (process.isMainFrame) {
  ipcRenderer.on(stopLocalPlaybackChannel, (event, deadline: unknown) => {
    const [port] = event.ports
    if (!port) return
    try {
      port.postMessage(typeof deadline === 'number' && Date.now() < deadline && stopLocalPlayback?.() === true)
    } finally {
      port.close()
    }
  })
}

const bridge: AppBridge = {
  getAppearance: () => ipcRenderer.invoke(appearanceChannel, 'get'),
  saveAppearance: (theme, migrate = false) => ipcRenderer.invoke(appearanceChannel, migrate ? 'migrate' : 'set', theme),
  commandLibrary: (command) => ipcRenderer.invoke(libraryChannel, command),
  onLibraryChanged(handler) {
    const listener = () => handler()
    ipcRenderer.on(libraryChangedChannel, listener)
    return () => { ipcRenderer.removeListener(libraryChangedChannel, listener) }
  },
  onStopLocalPlayback(handler) {
    stopLocalPlayback = handler
    return () => {
      if (stopLocalPlayback === handler) stopLocalPlayback = undefined
    }
  },
  commandLocalTrack: (command) => ipcRenderer.invoke(localTrackChannel, command),
  commandVkMusic: (command) => ipcRenderer.invoke(vkMusicChannel, command),
  onVkMusicChanged(handler) {
    const listener = (_event: Electron.IpcRendererEvent, result: VkMusicResult | undefined) => handler(result)
    ipcRenderer.on(vkMusicChangedChannel, listener)
    return () => { ipcRenderer.removeListener(vkMusicChangedChannel, listener) }
  },
  openVkCollection: target => ipcRenderer.invoke(vkCollectionsChannel, target),
  saveVkTrack: () => ipcRenderer.invoke(vkSaveChannel),
  addVkTrack: () => ipcRenderer.invoke(vkAddTrackChannel),
  removeVkTrack: (trackKey) => ipcRenderer.invoke(vkAddTrackChannel, 'remove', trackKey),
  getVkTrackMembership: () => ipcRenderer.invoke(vkAddTrackChannel, 'status'),
  commandVkView: (command) => ipcRenderer.invoke(vkViewChannel, command),
}

contextBridge.exposeInMainWorld('vkMusic', bridge)
