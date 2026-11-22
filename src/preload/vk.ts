import { ipcRenderer } from 'electron'
import { vkAddCurrentTrack, vkMusicCommands, vkPageRequestChannel, vkReadTrack, vkReadTrackMembership, vkRemoveCurrentTrack } from '../shared/vk-music'
import type { VkPageRequest } from '../shared/vk-music'
import { changeCurrentVkTrack, readCurrentVkTrackMembership } from './vk-add-track'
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
      else if (request.command === vkReadTrackMembership) port.postMessage(readCurrentVkTrackMembership(document))
      else if (request.command === vkAddCurrentTrack) port.postMessage(await changeCurrentVkTrack(document, request.deadline))
      else if (request.command === vkRemoveCurrentTrack) {
        if (typeof request.trackKey === 'string') {
          port.postMessage(await changeCurrentVkTrack(document, request.deadline, request.trackKey))
        }
      }
      else if (vkMusicCommands.includes(request.command)) port.postMessage(readVkMusicDocument(document, request.command))
    } catch {
      // A changed or closed VK document may no longer be able to reply.
    } finally {
      port.close()
    }
  })
}
