import { randomInt } from 'node:crypto'
import type { RepeatMode } from '../../shared/library'

export function queueOrder(ids: string[], current: string, shuffle: boolean): string[] {
  if (!shuffle) return ids
  const remaining = ids.filter((id) => id !== current)
  for (let index = remaining.length - 1; index > 0; index--) {
    const other = randomInt(index + 1)
    ;[remaining[index], remaining[other]] = [remaining[other], remaining[index]]
  }
  return [current, ...remaining]
}

export function nextQueueTrack(
  entries: readonly { id: string; available: boolean }[],
  current: string,
  direction: 'next' | 'previous' | 'ended',
  repeat: RepeatMode,
): string | undefined {
  const index = entries.findIndex((entry) => entry.id === current)
  if (index < 0) return undefined
  if (repeat === 'one' && direction === 'ended' && entries[index].available) return current
  const step = direction === 'previous' ? -1 : 1
  for (let distance = 1; distance <= entries.length; distance++) {
    const candidate = index + distance * step
    if (repeat !== 'all' && (candidate < 0 || candidate >= entries.length)) break
    const entry = entries[(candidate + entries.length) % entries.length]
    if (entry.available) return entry.id
  }
}
