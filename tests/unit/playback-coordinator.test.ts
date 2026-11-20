import { expect, test, vi } from 'vitest'
import { PlaybackCoordinator } from '../../src/main/playback/coordinator'

function deferred() {
  let resolve = () => {}
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

test('waits for local pause before opening VK, even with repeated commands', async () => {
  const pause = deferred()
  const stop = vi.fn(() => pause.promise)
  const open = vi.fn()
  const coordinator = new PlaybackCoordinator({
    local: { stop },
    online: { stop: vi.fn() },
  })

  const first = coordinator.run('online', open)
  const repeat = coordinator.run('online', open)
  await Promise.resolve()
  expect(stop).toHaveBeenCalledTimes(1)
  expect(open).not.toHaveBeenCalled()
  pause.resolve()
  await Promise.all([first, repeat])
  expect(open).toHaveBeenCalledTimes(2)
  expect(stop).toHaveBeenCalledTimes(1)
})

test('rejects a late acknowledgement and allows a fresh attempt after timeout', async () => {
  vi.useFakeTimers()
  try {
    const stale = deferred()
    const fresh = deferred()
    const stop = vi.fn<(signal: AbortSignal) => Promise<void>>()
      .mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise)
    const open = vi.fn()
    const coordinator = new PlaybackCoordinator({ local: { stop }, online: { stop: vi.fn() } }, 10)
    const failed = expect(coordinator.run('online', open)).rejects.toThrow('Playback stop was not confirmed')
    await vi.advanceTimersByTimeAsync(10)
    await failed
    expect(stop.mock.calls[0][0].aborted).toBe(true)

    const retry = coordinator.run('online', open)
    stale.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(open).not.toHaveBeenCalled()
    fresh.resolve()
    await retry
    expect(open).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

test('keeps local audio disabled when the VK view cannot confirm shutdown', async () => {
  const closed = deferred()
  const loading = deferred()
  const stop = vi.fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error('VK shutdown failed'))
    .mockReturnValueOnce(closed.promise)
  const enable = vi.fn()
  const coordinator = new PlaybackCoordinator({
    local: { stop: vi.fn(), enable },
    online: { stop },
  })
  const open = coordinator.run('online', () => loading.promise)

  await expect(coordinator.run('local', vi.fn())).rejects.toThrow('VK shutdown failed')
  expect(enable).not.toHaveBeenCalled()

  const local = coordinator.run('local', vi.fn())
  await Promise.resolve()
  expect(enable).not.toHaveBeenCalled()
  closed.resolve()
  await local
  expect(enable).toHaveBeenCalledOnce()
  loading.resolve()
  await open
})
