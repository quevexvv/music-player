import { MessageChannelMain } from 'electron'
import type { WebContents } from 'electron'
import { stopLocalPlaybackChannel } from '../../shared/app-bridge'

export function stopLocalPlayback(contents: WebContents, signal: AbortSignal, deadline: number): Promise<void> {
  const frame = contents.mainFrame
  const { port1, port2 } = new MessageChannelMain()
  let abort: () => void
  return new Promise<void>((resolve, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    port1.once('message', ({ data }) => {
      if (data !== true || signal.aborted || Date.now() >= deadline ||
        contents.isDestroyed() || frame !== contents.mainFrame) {
        reject(new Error('Local playback stop was not confirmed.'))
        return
      }
      try {
        contents.setAudioMuted(true)
        resolve()
      } catch (error) {
        reject(error)
      }
    })
    port1.once('close', () => reject(new Error('Local playback confirmation channel closed.')))
    port1.start()
    try {
      frame.postMessage(stopLocalPlaybackChannel, deadline, [port2])
    } catch (error) {
      port2.close()
      reject(error)
    }
  }).finally(() => {
    signal.removeEventListener('abort', abort)
    port1.close()
  })
}
