import { MessageChannelMain } from 'electron'
import type { WebContents } from 'electron'
import { vkAddCurrentTrack, vkMixControlKinds, vkMixPageFailures, vkPageRequestChannel, vkRemoveCurrentTrack } from '../../shared/vk-music'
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
const playbackStates = new Set<VkMusicState['mix']>(['unavailable', 'paused', 'playing', 'loading', 'ready'])
const commandTimeoutMs = 3000

export async function requestVkPage(contents: WebContents | undefined, command: VkPageRequest['command'], trackKey?: string): Promise<unknown> {
  if (!contents || contents.isDestroyed() || !isVkMusicPage(contents.getURL())) {
    return undefined
  }

  const frame = contents.mainFrame
  const origin = new URL(contents.getURL()).origin
  const timeoutMs = command === vkAddCurrentTrack || command === vkRemoveCurrentTrack ? 5000 : commandTimeoutMs
  const deadline = Date.now() + timeoutMs
  const { port1, port2 } = new MessageChannelMain()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), timeoutMs)
  })
  try {
    const reply = new Promise<unknown>((resolve) => {
      port1.once('message', (event) => resolve(event.data))
      port1.once('close', () => resolve(undefined))
      port1.start()
    })
    const request: VkPageRequest = { command, origin, deadline, trackKey }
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
  if (!contents || contents.isDestroyed()) return { ...unavailable, failure: 'no-view' }
  if (!isVkMusicPage(contents.getURL())) return { ...unavailable, failure: 'wrong-page' }
  const result = await requestVkPage(contents, command) as VkMusicResult | undefined
  if (!result) return { ...unavailable, failure: 'no-reply' }
  if (!playbackStates.has(result.state?.mix)) return { ...unavailable, failure: 'invalid-reply' }
  const dispatched = result.dispatched === true
  const failure = !dispatched && vkMixPageFailures.find((code) => code === result.failure)
  const probe = result.probe
  const count = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 99
  const diagnostic = failure && probe && count(probe.scopes) && count(probe.controls) &&
    count(probe.labelled) && count(probe.icons)
    ? { scopes: probe.scopes, controls: probe.controls, labelled: probe.labelled, icons: probe.icons,
      kinds: Array.isArray(probe.kinds) ? probe.kinds.slice(0, 8).filter(kind => vkMixControlKinds.includes(kind)) : [] }
    : undefined
  return {
    dispatched,
    ...(failure ? { failure } : {}),
    ...(diagnostic ? { probe: diagnostic } : {}),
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
