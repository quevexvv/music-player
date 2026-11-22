import { MessageChannelMain } from 'electron'
import type { WebContents } from 'electron'
import { vkCollectionKeys, vkCollectionMode } from '../../shared/vk-collections'
import type { VkCollectionTarget, VkCollections } from '../../shared/vk-collections'
import { vkAddCurrentTrack, vkMixControlKinds, vkMixPageFailures, vkOpenCollection, vkPageRequestChannel, vkRemoveCurrentTrack } from '../../shared/vk-music'
import type { VkMusicCommand, VkMusicResult, VkMusicState, VkPageRequest } from '../../shared/vk-music'
import { isVkMusicPage } from './navigation'

function readCollections(collections?: Partial<VkCollections>): VkCollections {
  return Object.fromEntries(vkCollectionKeys.map(key => [key, vkCollectionMode(collections?.[key])])) as VkCollections
}

export const unavailableMusic: VkMusicResult = {
  state: {
    mix: 'unavailable',
    mixSettingsVisible: false,
    controls: { mix: 'missing', settings: 'missing' },
    collections: readCollections(),
  },
  dispatched: false,
}
const playbackStates = new Set<VkMusicState['mix']>(['unavailable', 'paused', 'playing', 'loading', 'ready'])
const commandTimeoutMs = 3000

export async function requestVkPage(
  contents: WebContents | undefined, command: VkPageRequest['command'],
  { signal, trackKey, collection }: { signal?: AbortSignal; trackKey?: string; collection?: VkCollectionTarget } = {},
): Promise<unknown> {
  if (!contents || contents.isDestroyed() || signal?.aborted) {
    return undefined
  }

  const url = contents.getURL()
  if (!isVkMusicPage(url)) return undefined
  const frame = contents.mainFrame
  const timeoutMs = command === vkAddCurrentTrack || command === vkRemoveCurrentTrack ? 5000 : commandTimeoutMs
  const deadline = Date.now() + timeoutMs
  const { port1, port2 } = new MessageChannelMain()
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  try {
    const reply = new Promise<unknown>((resolve) => {
      abort = () => resolve(undefined)
      timer = setTimeout(abort, timeoutMs)
      signal?.addEventListener('abort', abort, { once: true })
      port1.once('message', (event) => resolve(event.data))
      port1.once('close', abort)
      port1.start()
    })
    const request: VkPageRequest = { command, url, deadline, trackKey, collection }
    frame.postMessage(vkPageRequestChannel, request, [port2])
    const result = await reply

    if (signal?.aborted || contents.isDestroyed() || frame !== contents.mainFrame) return undefined
    const currentUrl = contents.getURL()
    const openedCollection = command === vkOpenCollection && result === 'open' && isVkMusicPage(currentUrl) &&
      new URL(currentUrl).origin === new URL(url).origin
    if (currentUrl !== url && !openedCollection) return undefined

    return result
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
    if (abort) signal?.removeEventListener('abort', abort)
    port1.close()
    port2.close()
  }
}

export async function commandVkMusic(
  contents: WebContents | undefined, command: VkMusicCommand, signal?: AbortSignal,
): Promise<VkMusicResult> {
  if (!contents || contents.isDestroyed()) return { ...unavailableMusic, failure: 'no-view' }
  if (!isVkMusicPage(contents.getURL())) return { ...unavailableMusic, failure: 'wrong-page' }
  const result = await requestVkPage(contents, command, { signal }) as VkMusicResult | undefined
  if (signal?.aborted) return { ...unavailableMusic, failure: 'page-changed' }
  if (!result) return { ...unavailableMusic, failure: 'no-reply' }
  if (!playbackStates.has(result.state?.mix)) return { ...unavailableMusic, failure: 'invalid-reply' }
  const dispatched = result.dispatched === true
  const failure = vkMixPageFailures.find((code) => code === result.failure)
  const control = (value: unknown) => value === null ? null : vkMixPageFailures.find(code => code === value)
  const mix = control(result.state.controls?.mix)
  const settings = control(result.state.controls?.settings)
  if (mix === undefined || settings === undefined) return { ...unavailableMusic, failure: 'invalid-reply' }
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
      mixSettingsOpen: result.state.mixSettingsOpen === true,
      controls: { mix, settings },
      collections: readCollections(result.state.collections),
    },
  }
}
