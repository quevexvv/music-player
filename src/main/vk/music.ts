import { MessageChannelMain } from 'electron'
import type { WebContents } from 'electron'
import { vkPageRequestChannel } from '../../shared/vk-music'
import type { VkMusicCommand, VkMusicResult, VkMusicState, VkPageRequest } from '../../shared/vk-music'
import { isVkMusicPage } from './navigation'

const unavailable: VkMusicResult = {
  state: {
    mix: 'unavailable',
    mixSettingsVisible: false,
    collections: { forYou: false, discoveries: false, newReleases: false, genres: false },
  },
  dispatched: false,
}
const playbackStates = new Set<VkMusicState['mix']>(['unavailable', 'paused', 'playing', 'loading'])
const commandTimeoutMs = 3000

export async function requestVkPage(contents: WebContents | undefined, command: VkPageRequest['command']): Promise<unknown> {
  if (!contents || contents.isDestroyed() || !isVkMusicPage(contents.getURL())) {
    return undefined
  }

  const frame = contents.mainFrame
  const origin = new URL(contents.getURL()).origin
  const deadline = Date.now() + commandTimeoutMs
  const { port1, port2 } = new MessageChannelMain()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), commandTimeoutMs)
  })
  try {
    const reply = new Promise<unknown>((resolve) => {
      port1.once('message', (event) => resolve(event.data))
      port1.once('close', () => resolve(undefined))
      port1.start()
    })
    const request: VkPageRequest = { command, origin, deadline }
    frame.postMessage(vkPageRequestChannel, request, [port2])
    const result = await Promise.race([reply, timeout])

    if (contents.isDestroyed() || frame !== contents.mainFrame || new URL(contents.getURL()).origin !== origin ||
      !isVkMusicPage(contents.getURL())) {
      return undefined
    }

    return result
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
    port1.close()
  }
}

export async function commandVkMusic(contents: WebContents | undefined, command: VkMusicCommand): Promise<VkMusicResult> {
  const result = await requestVkPage(contents, command) as VkMusicResult | undefined
  if (!result || !playbackStates.has(result.state?.mix)) return unavailable
  return {
    dispatched: result.dispatched === true,
    state: {
      mix: result.state.mix,
      mixSettingsVisible: result.state.mixSettingsVisible === true,
      collections: {
        forYou: result.state.collections?.forYou === true,
        discoveries: result.state.collections?.discoveries === true,
        newReleases: result.state.collections?.newReleases === true,
        genres: result.state.collections?.genres === true,
      },
    },
  }
}
