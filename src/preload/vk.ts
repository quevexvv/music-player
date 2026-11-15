import { ipcRenderer } from 'electron'
import { vkMusicCommands, vkPageRequestChannel } from '../shared/vk-music'
import type { VkPageRequest } from '../shared/vk-music'
import { readVkMusicDocument } from './vk-music-document'

ipcRenderer.on(vkPageRequestChannel, (event, request: VkPageRequest) => {
  const [port] = event.ports
  if (!port) return

  try {
    if (!request || !vkMusicCommands.includes(request.command) ||
      !Number.isFinite(request.deadline) || Date.now() >= request.deadline ||
      location.origin !== request.origin || location.pathname !== '/audio') {
      return
    }

    port.postMessage(readVkMusicDocument(document, request.command))
  } finally {
    port.close()
  }
})
