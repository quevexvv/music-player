import { ipcRenderer } from 'electron'
import { isVkCollectionTarget } from '../shared/vk-collections'
import { vkAddCurrentTrack, vkMusicCommands, vkOpenCollection, vkPageRequestChannel, vkReadTrack, vkReadTrackMembership, vkRemoveCurrentTrack } from '../shared/vk-music'
import type { VkPageRequest } from '../shared/vk-music'
import { isVkMusicPage, isVkSiteOrigin } from '../shared/vk-navigation'
import { changeCurrentVkTrack, readCurrentVkTrackMembership } from './vk-add-track'
import { openVkCollection } from './vk-collections'
import { handleVkMixCommand } from './vk-music-document'
import { observeVkSource, readVkSource } from './vk-source'

if (process.isMainFrame && isVkSiteOrigin(location.origin)) {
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
        location.href !== request.url || !isVkMusicPage(location.href)) {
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
      else if (request.command === vkOpenCollection) {
        if (isVkCollectionTarget(request.collection)) port.postMessage(openVkCollection(document, request.collection))
      }
      else if (vkMusicCommands.includes(request.command)) {
        port.postMessage(await handleVkMixCommand(document, request.command, request.url, request.deadline))
      }
    } catch {
      // A changed or closed VK document may no longer be able to reply.
    } finally {
      port.close()
    }
  })
}
