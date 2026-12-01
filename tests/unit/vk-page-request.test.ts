import type { WebContents } from 'electron'
import { afterEach, expect, test, vi } from 'vitest'
import { requestVkTrackSource } from '../../src/main/vk/page-request'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class Port extends EventEmitter {
    start() {}
    close = vi.fn()
  }

  return {
    MessageChannelMain: class {
      port1 = new Port()
      port2 = Object.assign(new Port(), { reply: (data: unknown) => this.port1.emit('message', { data }) })
    },
  }
})

function page() {
  let url = 'https://vk.com/audio'
  const mainFrame = { postMessage: vi.fn() }
  const contents = { mainFrame, isDestroyed: () => false, getURL: () => url }
  return {
    contents: contents as unknown as WebContents,
    mainFrame,
    navigate: () => { url += '?fixture=other' },
  }
}

afterEach(() => vi.useRealTimers())

test('times out without dispatching a second action', async () => {
  vi.useFakeTimers()
  const { contents, mainFrame } = page()
  const result = requestVkTrackSource(contents)
  await vi.advanceTimersByTimeAsync(3000)
  await expect(result).resolves.toBeUndefined()
  expect(mainFrame.postMessage).toHaveBeenCalledOnce()
  expect(mainFrame.postMessage.mock.calls[0][2][0].close).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

test('cancels pending requests immediately when the page is invalidated', async () => {
  vi.useFakeTimers()
  const { contents, mainFrame } = page()
  const controller = new AbortController()
  const result = requestVkTrackSource(contents, controller.signal)
  controller.abort()
  await expect(result).resolves.toBeUndefined()
  expect(mainFrame.postMessage.mock.calls[0][2][0].close).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

test('rejects a reply after the in-page URL changes even if the navigation event is late', async () => {
  const { contents, mainFrame, navigate } = page()
  const result = requestVkTrackSource(contents)
  expect(mainFrame.postMessage.mock.calls[0][1].url).toBe('https://vk.com/audio')
  expect(mainFrame.postMessage.mock.calls[0][1].command).toBe('read-track')
  navigate()
  mainFrame.postMessage.mock.calls[0][2][0].reply({ dispatched: false })
  await expect(result).resolves.toBeUndefined()
})
