import { ipcRenderer } from 'electron'
import { vkMusicCommands, vkPageRequestChannel, vkReadTrack } from '../shared/vk-music'
import type { VkPageRequest } from '../shared/vk-music'
import { readVkMusicDocument } from './vk-music-document'
import { observeVkSource, readVkSource } from './vk-source'

const vkOrigins = ['https://vk.ru', 'https://vk.com']
if (process.isMainFrame && vkOrigins.includes(location.origin)) {
  if (location.pathname === '/audio') observeVkSource()
  listenForRequests()
}

function listenForRequests(): void {
  ipcRenderer.on(vkPageRequestChannel, (event, request: VkPageRequest) => {
    const [port] = event.ports
    if (!port) return

    try {
      if (!request ||
        !Number.isFinite(request.deadline) || Date.now() >= request.deadline ||
        location.origin !== request.origin || !vkOrigins.includes(location.origin) || location.pathname !== '/audio') {
        return
      }

      if (request.command === vkReadTrack) port.postMessage(readVkSource())
      else if (vkMusicCommands.includes(request.command)) port.postMessage(readVkMusicDocument(document, request.command))
    } finally {
      port.close()
    }
  })
}
