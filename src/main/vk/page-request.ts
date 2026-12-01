import { MessageChannelMain } from 'electron'
import type { WebContents } from 'electron'
import { vkPageRequestChannel, vkReadTrack } from '../../shared/vk-music'
import type { VkPageRequest } from '../../shared/vk-music'
import { isVkMusicPage } from './navigation'

const commandTimeoutMs = 3000

export async function requestVkTrackSource(contents: WebContents, signal?: AbortSignal): Promise<unknown> {
  if (contents.isDestroyed() || signal?.aborted) {
    return undefined
  }

  const url = contents.getURL()
  if (!isVkMusicPage(url)) return undefined
  const frame = contents.mainFrame
  const deadline = Date.now() + commandTimeoutMs
  const { port1, port2 } = new MessageChannelMain()
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  try {
    const reply = new Promise<unknown>((resolve) => {
      abort = () => resolve(undefined)
      timer = setTimeout(abort, commandTimeoutMs)
      signal?.addEventListener('abort', abort, { once: true })
      port1.once('message', (event) => resolve(event.data))
      port1.once('close', abort)
      port1.start()
    })
    const request: VkPageRequest = { command: vkReadTrack, url, deadline }
    frame.postMessage(vkPageRequestChannel, request, [port2])
    const result = await reply

    if (signal?.aborted || contents.isDestroyed() || frame !== contents.mainFrame) return undefined
    return contents.getURL() === url ? result : undefined
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
    if (abort) signal?.removeEventListener('abort', abort)
    port1.close()
    port2.close()
  }
}
