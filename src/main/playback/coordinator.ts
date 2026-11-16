import { playbackStopTimeoutMs } from '../../shared/app-bridge'

type Source = 'local' | 'online'

interface PlaybackEndpoint {
  stop(signal: AbortSignal, deadline: number): Promise<void> | void
  enable?(): void
}

export class PlaybackCoordinator {
  private active: Source = 'local'
  private queue = Promise.resolve()

  constructor(
    private readonly endpoints: Record<Source, PlaybackEndpoint>,
    private readonly timeoutMs = playbackStopTimeoutMs,
  ) {}

  async run<T>(source: Source, command: () => T): Promise<T> {
    const transition = this.queue.then(async () => {
      if (this.active !== source) {
        await this.stopActive()
        this.endpoints[source].enable?.()
        this.active = source
      }
      return { result: command() }
    })

    // Loading a page can outlast the handoff. Its close command can still run.
    this.queue = transition.then(() => {}, () => {})
    return (await transition).result
  }

  private async stopActive(): Promise<void> {
    const controller = new AbortController()
    const deadline = Date.now() + this.timeoutMs
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const error = new Error('Playback stop was not confirmed.')
        controller.abort(error)
        reject(error)
      }, this.timeoutMs)
    })

    try {
      await Promise.race([timeout, this.endpoints[this.active].stop(controller.signal, deadline)])
    } finally {
      clearTimeout(timer)
    }
  }
}
