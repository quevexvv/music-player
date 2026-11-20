import { contextBridge, ipcRenderer } from 'electron'
import { localTrackChannel } from '../shared/local-track'
import { vkMusicChannel, vkSaveChannel, vkViewChannel } from '../shared/vk-view'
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
  onStopLocalPlayback(handler) {
    stopLocalPlayback = handler
    return () => {
      if (stopLocalPlayback === handler) stopLocalPlayback = undefined
    }
  },
  commandLocalTrack: (command) => ipcRenderer.invoke(localTrackChannel, command),
  commandVkMusic: (command) => ipcRenderer.invoke(vkMusicChannel, command),
  saveVkTrack: () => ipcRenderer.invoke(vkSaveChannel),
  commandVkView: (command) => ipcRenderer.invoke(vkViewChannel, command),
}

contextBridge.exposeInMainWorld('vkMusic', bridge)
