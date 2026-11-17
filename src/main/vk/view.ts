import { once } from 'node:events'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { app, dialog, session, WebContentsView } from 'electron'
import type { BrowserWindow, Session } from 'electron'
import { vkCaptureFailures, vkReadTrack } from '../../shared/vk-music'
import type { VkMusicCommand, VkMusicResult } from '../../shared/vk-music'
import type { VkSaveResult, VkSessionMode, VkSessionNotice } from '../../shared/vk-view'
import { mediaUrl } from './dash'
import { audioCdnDomains, directAudioUrl, readDirectTrack } from './direct-audio'
import { commandVkMusic, requestVkPage } from './music'
import { isAllowedVkNavigation, isVkMusicPage, vkMusicUrl } from './navigation'
import { publishTrack, readSnapshot, resolveDirectTrack, resolveTrack } from './save-track'
import { getVkSessionMode } from './session-protection'

const vkToolbarHeight = 112
const savedPartition = 'vk-protected'
const diagnosticMedia = new Map([
  ['application/dash+xml', 'dash'],
  ['application/vnd.apple.mpegurl', 'hls'],
  ['application/x-mpegurl', 'hls'],
  ['audio/mpeg', 'mp3'],
  ['audio/mp4', 'mp4'],
  ['audio/aac', 'aac'],
  ['audio/webm', 'webm'],
  ['audio/ogg', 'ogg'],
])

export class VkView {
  private view?: WebContentsView
  private closing?: Promise<void>
  private visible = false
  private playbackEnabled = false
  private browserSession?: Session
  private mode?: Promise<VkSessionMode>
  private openRequest = 0
  private clearingSession?: Promise<VkSessionNotice | void>
  private readonly manifests = new Set<string>()
  private readonly directAudio = new Map<string, { url: URL, length?: number }>()
  private readonly directRedirects = new Map<number, string>()
  private readonly mediaDiagnostics = new Set<string>()
  private readonly diagnoseMedia = !app.isPackaged && Boolean(process.env.ELECTRON_RENDERER_URL)
  private page = new AbortController()

  constructor(private readonly window: BrowserWindow) {
    this.window.on('resize', () => this.resize())
    this.window.on('close', (event) => {
      if (!this.clearingSession) {
        this.close()
        return
      }

      event.preventDefault()
      void this.clearingSession.then((notice) => {
        if (!notice && !this.window.isDestroyed()) this.window.close()
      }, () => {})
    })
  }

  async open(): Promise<void> {
    if (this.view) return

    const request = ++this.openRequest
    await this.closing
    const browserSession = await this.getSession()
    if (request !== this.openRequest) return

    const view = new WebContentsView({
      webPreferences: {
        session: browserSession,
        preload: join(__dirname, '../preload/vk.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    })

    const guardNavigation = (event: { url: string; preventDefault(): void }) => {
      if (!isAllowedVkNavigation(event.url)) event.preventDefault()
    }
    view.webContents.on('will-frame-navigate', guardNavigation)
    view.webContents.on('will-redirect', guardNavigation)
    view.webContents.on('did-start-navigation', (event) => {
      if (event.isMainFrame && !event.isSameDocument) this.resetMedia()
    })
    view.webContents.on('render-process-gone', () => this.resetMedia())
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

    view.setVisible(this.visible)
    view.webContents.setAudioMuted(!this.playbackEnabled)
    this.view = view
    this.window.contentView.addChildView(view)
    this.resize()

    const readiness = new AbortController()
    try {
      const contents = view.webContents
      // The controls can run once the document is ready, even if assets are still loading.
      const documentReady = once(contents, 'dom-ready', { signal: readiness.signal })
      const load = Promise.resolve().then(() => contents.loadURL(vkMusicUrl))
      await Promise.race([documentReady, load])
    } catch {
      if (this.view === view) {
        this.close()
        throw new Error('Could not open VK Music.')
      }
    } finally {
      readiness.abort()
    }
  }

  setVisible(visible: boolean): void {
    this.visible = visible
    this.view?.setVisible(visible)
  }

  setPlaybackEnabled(enabled: boolean): void {
    const contents = this.view?.webContents
    if (contents && !contents.isDestroyed()) {
      contents.setAudioMuted(!enabled)
      if (contents.isAudioMuted() === enabled) throw new Error('VK audio output did not change.')
    }
    this.playbackEnabled = enabled
  }

  close(): Promise<void> | undefined {
    this.openRequest++
    this.resetMedia()
    if (!this.view) return this.closing

    const view = this.view
    const contents = view.webContents
    if (!contents.isDestroyed()) {
      contents.setAudioMuted(true)
      this.closing = new Promise<void>((resolve) => {
        contents.once('destroyed', () => {
          this.closing = undefined
          resolve()
        })
      })
    }
    this.view = undefined
    try {
      this.window.contentView.removeChildView(view)
    } finally {
      if (!contents.isDestroyed()) contents.close({ waitForBeforeUnload: false })
    }
    return this.closing
  }

  logout(): Promise<VkSessionNotice | void> {
    this.close()
    this.clearingSession ??= this.clearSession().finally(() => {
      this.clearingSession = undefined
    })
    return this.clearingSession
  }

  status(): Promise<VkSessionMode> {
    this.mode ??= getVkSessionMode()
    return this.mode
  }

  music(command: VkMusicCommand): Promise<VkMusicResult> {
    return commandVkMusic(this.view?.webContents, command)
  }

  async saveTrack(): Promise<VkSaveResult> {
    const contents = this.view?.webContents
    const browserSession = this.browserSession
    if (!contents || !browserSession) return 'unavailable'
    const signal = this.page.signal
    const capture = await requestVkPage(contents, vkReadTrack)
    const direct = readDirectTrack(capture)
    const observed = direct && this.directAudio.get(direct.url.href)
    const snapshot = readSnapshot(capture)
    const manifests = [...this.manifests].reverse()
    const source = direct && observed ? { format: 'mp3', direct, observed } as const
      : snapshot && manifests.length ? { format: 'm4a', snapshot } as const : null
    if (!source || signal.aborted) {
      if (this.diagnoseMedia) {
        const reason = vkCaptureFailures.find(code => code === capture)
        const status = direct ? 'direct-unobserved' : snapshot ? 'ready'
          : capture && typeof capture === 'object' && 'directUrl' in capture ? 'direct-unsupported'
          : reason ?? (capture === undefined ? 'no-reply' : 'invalid-snapshot')
        const media = [...this.mediaDiagnostics].sort().join(',') || 'none'
        console.info(`[VK save] source=${status} manifests=${manifests.length} media=${media} aborted=${signal.aborted}`)
      }
      return 'unavailable'
    }

    const { canceled, filePaths } = await dialog.showOpenDialog(this.window, {
      title: 'Выбрать папку для трека',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (canceled || !filePaths[0]) return 'canceled'
    signal.throwIfAborted()
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(45_000)])
    const stats = this.diagnoseMedia ? { manifestsRead: 0, audioReplies: 0, matched: 0 } : undefined
    const request = browserSession.fetch.bind(browserSession)
    const audio = await (source.format === 'mp3'
      ? resolveDirectTrack(request, source.direct, source.observed.url, deadline, source.observed.length)
      : resolveTrack(request, manifests, source.snapshot, deadline, stats))
      .catch((error: unknown) => {
        if (stats) console.info(`[VK save] stage=resolve aborted=${deadline.aborted}`)
        throw error
      })
    if (!audio) {
      if (stats && source.format === 'mp3') {
        console.info('[VK save] stage=resolve format=mp3')
      } else if (stats) {
        console.info(`[VK save] stage=resolve manifestsRead=${stats.manifestsRead} audioReplies=${stats.audioReplies} matched=${stats.matched}`)
      }
      return 'unavailable'
    }
    try {
      await publishTrack(filePaths[0], audio, deadline, source.format)
    } catch (error) {
      if (this.diagnoseMedia) console.info('[VK save] stage=write')
      throw error
    }
    return 'saved'
  }

  private resetMedia(): void {
    this.manifests.clear()
    this.directAudio.clear()
    this.directRedirects.clear()
    this.mediaDiagnostics.clear()
    this.page.abort()
    this.page = new AbortController()
  }

  private async clearSession(): Promise<VkSessionNotice | void> {
    const browserSession = await this.getSession()
    await browserSession.clearData()
    await browserSession.cookies.flushStore()
    if (browserSession.getStoragePath() === null) {
      const savedPath = join(app.getPath('sessionData'), 'Partitions', savedPartition)
      const savedProfileMayExist = await stat(savedPath).then(
        () => true,
        (error: NodeJS.ErrnoException) => error.code !== 'ENOENT',
      )
      if (savedProfileMayExist) return 'saved-session-unavailable'
    }
  }

  private resize(): void {
    if (!this.view) return

    const [width, height] = this.window.getContentSize()
    this.view.setBounds({ x: 0, y: vkToolbarHeight, width, height: Math.max(0, height - vkToolbarHeight) })
  }

  private async getSession(): Promise<Session> {
    const mode = await this.status()
    if (this.browserSession) return this.browserSession

    const partition = mode === 'persistent' ? `persist:${savedPartition}` : 'vk'
    const browserSession = session.fromPartition(partition, { cache: false })
    browserSession.webRequest.onBeforeRequest((request, callback) => {
      const isDocument = request.resourceType === 'mainFrame' || request.resourceType === 'subFrame'
      callback({ cancel: isDocument && !isAllowedVkNavigation(request.url) })
    })
    const mediaFilter = {
      urls: this.diagnoseMedia ? ['https://*/*'] : audioCdnDomains.map(domain => `https://*.${domain}/*`),
    }
    browserSession.webRequest.onBeforeRedirect(mediaFilter, (response) => {
      const contents = this.view?.webContents
      const original = directAudioUrl(response.url)
      if (!contents || response.webContentsId !== contents.id || response.resourceType !== 'media' ||
        response.method !== 'GET' || !isVkMusicPage(contents.getURL()) || !original ||
        !directAudioUrl(response.redirectURL) || this.directRedirects.has(response.id)) return
      this.directRedirects.set(response.id, original.href)
      if (this.directRedirects.size > 32) this.directRedirects.delete(this.directRedirects.keys().next().value!)
    })
    browserSession.webRequest.onResponseStarted(mediaFilter, (response) => {
      const original = this.directRedirects.get(response.id)
      this.directRedirects.delete(response.id)
      const contents = this.view?.webContents
      if (!contents || !isVkMusicPage(contents.getURL()) || response.method !== 'GET' ||
        (response.webContentsId !== undefined && response.webContentsId !== contents.id) ||
        (response.statusCode !== 200 && response.statusCode !== 206)) return
      const mime = Object.entries(response.responseHeaders ?? {})
        .find(([name]) => name.toLowerCase() === 'content-type')?.[1][0]?.split(';')[0].trim().toLowerCase()
      const isMediaCdn = Boolean(mediaUrl(response.url))
      if (mime === 'audio/mpeg' && response.resourceType === 'media' && response.webContentsId === contents.id) {
        const directUrl = directAudioUrl(response.url)
        if (directUrl) {
          const header = (key: string) => Object.entries(response.responseHeaders ?? {})
            .find(([name]) => name.toLowerCase() === key)?.[1][0]
          const total = response.statusCode === 206 ? /\/([1-9]\d*)$/.exec(header('content-range') ?? '')?.[1]
            : header('content-length')
          const length = Number(total)
          const key = original ?? directUrl.href
          this.directAudio.delete(key)
          this.directAudio.set(key, { url: directUrl, length: Number.isSafeInteger(length) && length > 0 ? length : undefined })
          if (this.directAudio.size > 16) this.directAudio.delete(this.directAudio.keys().next().value!)
        }
      }
      if (this.diagnoseMedia) {
        const kind = diagnosticMedia.get(mime ?? '') ?? (response.resourceType === 'media' ? 'other-media' : undefined)
        if (kind) {
          const origin = isMediaCdn ? 'okcdn' : 'other'
          const owner = response.webContentsId === undefined ? '-unattributed' : ''
          this.mediaDiagnostics.add(`${kind}-${origin}${owner}`)
        }
      }
      if (response.webContentsId !== contents.id || response.statusCode !== 200 ||
        !isMediaCdn || mime !== 'application/dash+xml') return
      this.manifests.delete(response.url)
      this.manifests.add(response.url)
      if (this.manifests.size > 4) this.manifests.delete(this.manifests.values().next().value!)
    })
    browserSession.setPermissionCheckHandler(() => false)
    browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    browserSession.on('will-download', (event) => event.preventDefault())
    this.browserSession = browserSession
    return browserSession
  }
}
