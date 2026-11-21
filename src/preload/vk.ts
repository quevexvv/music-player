import { ipcRenderer } from 'electron'
import { vkAddCurrentTrack, vkMusicCommands, vkPageRequestChannel, vkReadTrack } from '../shared/vk-music'
import type { VkPageRequest } from '../shared/vk-music'
import { addCurrentVkTrack } from './vk-add-track'
import { readVkMusicDocument } from './vk-music-document'
import { observeVkSource, readVkSource } from './vk-source'

const vkOrigins = ['https://vk.ru', 'https://vk.com']
if (process.isMainFrame && vkOrigins.includes(location.origin)) {
  observeVkSource()
  listenForRequests()
}

function listenForRequests(): void {
  ipcRenderer.on(vkPageRequestChannel, async (event, request: VkPageRequest) => {
    const [port] = event.ports
    if (!port) return

    try {
      if (!request ||
        !Number.isFinite(request.deadline) || Date.now() >= request.deadline ||
        location.origin !== request.origin || !vkOrigins.includes(location.origin) || location.pathname !== '/audio') {
        return
      }

      if (request.command === vkReadTrack) port.postMessage(readVkSource())
      else if (request.command === vkAddCurrentTrack) port.postMessage(await addCurrentVkTrack(document, request.deadline))
      else if (vkMusicCommands.includes(request.command)) port.postMessage(readVkMusicDocument(document, request.command))
    } catch {
      // A changed or closed VK document may no longer be able to reply.
    } finally {
      port.close()
    }
  })
}
