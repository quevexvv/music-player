import { contextBridge, ipcRenderer } from 'electron'
import { vkViewChannel } from '../shared/vk-view'
import type { AppBridge } from '../shared/vk-view'

const bridge: AppBridge = {
  commandVkView: (command) => ipcRenderer.invoke(vkViewChannel, command),
}

contextBridge.exposeInMainWorld('vkMusic', bridge)
