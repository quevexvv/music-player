import { contextBridge, ipcRenderer } from 'electron'
import { localTrackChannel } from '../shared/local-track'
import { vkMusicChannel, vkSaveChannel, vkViewChannel } from '../shared/vk-view'
import type { AppBridge } from '../shared/app-bridge'

const bridge: AppBridge = {
  commandLocalTrack: (command) => ipcRenderer.invoke(localTrackChannel, command),
  commandVkMusic: (command) => ipcRenderer.invoke(vkMusicChannel, command),
  saveVkTrack: () => ipcRenderer.invoke(vkSaveChannel),
  commandVkView: (command) => ipcRenderer.invoke(vkViewChannel, command),
}

contextBridge.exposeInMainWorld('vkMusic', bridge)
