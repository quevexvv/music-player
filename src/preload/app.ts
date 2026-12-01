import { contextBridge, ipcRenderer } from 'electron'
import { vkWindowStartChannel, vkWindowUnavailableChannel } from '../shared/app-bridge'
import type { VkWindowBridge } from '../shared/app-bridge'

const bridge: VkWindowBridge = {
  start: () => ipcRenderer.invoke(vkWindowStartChannel),
  onUnavailable(handler) {
    const listener = () => handler()
    ipcRenderer.on(vkWindowUnavailableChannel, listener)
    return () => { ipcRenderer.removeListener(vkWindowUnavailableChannel, listener) }
  },
}

if (process.isMainFrame) contextBridge.exposeInMainWorld('vkWindow', bridge)
