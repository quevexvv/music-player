import { ipcRenderer } from 'electron'
import { vkPageRequestChannel, vkReadTrack } from '../shared/vk-music'
import type { VkPageRequest } from '../shared/vk-music'
import { getMusicHomeRedirect, isVkMusicPage, isVkSiteOrigin } from '../shared/vk-navigation'
import { installVkDownloadButton } from './vk-download-button'
import { installVkMusicContent } from './vk-music-content'
import { installVkMusicLayout } from './vk-music-layout'
import { observeVkSource, readVkSource } from './vk-source'

if (process.isMainFrame && isVkSiteOrigin(location.origin)) {
  window.navigation.addEventListener('currententrychange', redirectRemovedSection)
  observeVkSource()
  listenForRequests()
  installVkMusicLayout()
  installVkDownloadButton(installVkMusicContent())
}

function redirectRemovedSection(): void {
  const destination = getMusicHomeRedirect(location.href)
  if (destination) location.replace(destination)
}

function listenForRequests(): void {
  ipcRenderer.on(vkPageRequestChannel, (event, request: VkPageRequest) => {
    const [port] = event.ports
    if (!port) return

    try {
      if (request?.command !== vkReadTrack ||
        !Number.isFinite(request.deadline) || Date.now() >= request.deadline ||
        location.href !== request.url || !isVkMusicPage(location.href)) {
        return
      }

      port.postMessage(readVkSource())
    } catch {
      // A changed or closed VK document may no longer be able to reply.
    } finally {
      port.close()
    }
  })
}
