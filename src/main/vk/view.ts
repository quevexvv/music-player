import { once } from 'node:events'
import { join } from 'node:path'
import { app, dialog, session, WebContentsView } from 'electron'
import type { BrowserWindow, Session, WebContents, WebFrameMain } from 'electron'
import { vkWindowUnavailableChannel } from '../../shared/app-bridge'
import { vkCaptureFailures } from '../../shared/vk-music'
import { getMusicHomeRedirect } from '../../shared/vk-navigation'
import type { VkSaveResult, VkSessionMode } from '../../shared/vk-view'
import { decodeWebp } from './artwork'
import { mediaUrl } from './dash'
import { audioCdnDomains, directAudioUrl, readDirectTrack } from './direct-audio'
import { requestVkTrackSource } from './page-request'
import { isAllowedVkNavigation, isVkMusicPage, vkMusicUrl } from './navigation'
import type { TrackResolutionStats } from './save-track'
import { publishTrack, readSnapshot, resolveDirectTrack, resolveTrack } from './save-track'
import { getVkSessionMode } from './session-protection'
import { prepareTrackExport } from './track-metadata'

const vkLoadTimeoutMs = 12000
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
  private siteUnavailable = false
  private browserSession?: Session
  private mode?: Promise<VkSessionMode>
  private openRequest = 0
  private readonly manifests = new Set<string>()
  private readonly directAudio = new Map<string, { url: URL, length?: number }>()
  private readonly directRedirects = new Map<number, string>()
  private readonly mediaDiagnostics = new Set<string>()
  private readonly diagnoseMedia = !app.isPackaged && Boolean(process.env.ELECTRON_RENDERER_URL)
  private page = new AbortController()

  constructor(private readonly window: BrowserWindow) {
    this.window.on('resize', () => this.resize())
    this.window.on('close', () => { void this.close() })
  }

  async start(): Promise<void> {
    if (this.view && !this.siteUnavailable) return
    if (this.view) void this.close()

    const request = ++this.openRequest
    await this.closing
    const browserSession = await this.getSession()
    if (request !== this.openRequest || this.window.isDestroyed()) return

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
      if (event.isMainFrame && !event.isSameDocument && this.view === view) this.resetMedia()
    })
    view.webContents.on('render-process-gone', () => {
      if (this.view !== view) return
      this.resetMedia()
      this.reportSiteUnavailable()
    })
    view.webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3 && this.view === view) this.reportSiteUnavailable()
    })
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

    view.setVisible(false)
    this.view = view
    this.window.contentView.addChildView(view)
    this.resize()

    try {
      await this.loadMusicPage(view.webContents)
      if (this.view === view && this.siteUnavailable) throw new Error('VK Music did not load.')
    } catch {
      if (this.view === view) {
        void this.close()
        throw new Error('Could not open VK Music.')
      }
    }
    if (this.view === view) {
      view.setVisible(true)
      view.webContents.focus()
    }
  }

  private async loadMusicPage(contents: WebContentsView['webContents']): Promise<void> {
    const readiness = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      // The controls can run once the document is ready, even if assets are still loading.
      const documentReady = once(contents, 'dom-ready', { signal: readiness.signal })
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error('VK page load timed out.'))
          if (!contents.isDestroyed()) contents.stop()
        }, vkLoadTimeoutMs)
      })
      await Promise.race([documentReady, contents.loadURL(vkMusicUrl), timeout])
    } finally {
      readiness.abort()
      clearTimeout(timer)
    }
  }

  private close(): Promise<void> | undefined {
    this.openRequest++
    this.siteUnavailable = false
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

  private reportSiteUnavailable(): void {
    if (this.siteUnavailable) return
    this.siteUnavailable = true
    this.view?.setVisible(false)
    if (!this.window.webContents.isDestroyed()) this.window.webContents.send(vkWindowUnavailableChannel)
  }

  canDownloadFrom(sender: WebContents, frame: WebFrameMain | null): boolean {
    return this.view?.webContents === sender && this.view.getVisible() && !this.siteUnavailable &&
      frame !== null && frame === sender.mainFrame && isVkMusicPage(frame.url)
  }

  async saveTrack(): Promise<VkSaveResult> {
    const contents = this.view?.webContents
    const browserSession = this.browserSession
    if (!contents || !browserSession || this.siteUnavailable) return 'unavailable'
    const signal = this.page.signal
    const capture = await requestVkTrackSource(contents, signal)
    const direct = readDirectTrack(capture)
    const observed = direct && this.directAudio.get(direct.url.href)
    const snapshot = readSnapshot(capture)
    const manifests = [...this.manifests].reverse()
    const source = direct && observed ? { format: 'mp3', direct, observed } as const
      : snapshot && manifests.length ? { format: 'm4a', snapshot } as const : null
    if (!source || signal.aborted) {
      if (this.diagnoseMedia) {
        const evidence = capture && typeof capture === 'object' && 'failure' in capture ? capture as Record<string, unknown> : undefined
        const reason = vkCaptureFailures.find(code => code === (evidence?.failure ?? capture))
        const status = direct ? 'direct-unobserved' : snapshot ? 'ready'
          : capture && typeof capture === 'object' && 'directUrl' in capture ? 'direct-unsupported'
          : reason ?? (capture === undefined ? 'no-reply' : 'invalid-snapshot')
        const media = [...this.mediaDiagnostics].sort().join(',') || 'none'
        const count = (key: string) => {
          const value = evidence?.[key]
          return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 256 ? value : '-'
        }
        const detail = reason && evidence ? ` fragments=${count('fragments')} matches=${count('matches')} ranges=${count('ranges')}` : ''
        console.info(`[VK save] source=${status} manifests=${manifests.length} media=${media} aborted=${signal.aborted}${detail}`)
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
    const stats: TrackResolutionStats | undefined = this.diagnoseMedia
      ? { manifestsRead: 0, durationSkipped: 0, representationRequests: 0, rejected: new Set(), audioReplies: 0, matched: 0 }
      : undefined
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
        console.info('[VK save] stage=resolve format=mp3 matched=no')
      } else if (stats) {
        console.info(`[VK save] stage=resolve manifestsRead=${stats.manifestsRead} durationSkipped=${stats.durationSkipped} representationRequests=${stats.representationRequests} audioReplies=${stats.audioReplies} matched=${stats.matched} rejected=${[...stats.rejected].join(',') || 'none'}`)
      }
      return 'unavailable'
    }
    try {
      const artworkStats = this.diagnoseMedia
        ? { candidates: 0, attempted: 0, received: 0, usable: false, written: false } : undefined
      const prepared = await prepareTrackExport(audio, source.format, capture, request, deadline,
        (cover) => decodeWebp(this.window.webContents, cover), artworkStats)
      if (artworkStats) {
        const { candidates, attempted, received, usable, written } = artworkStats
        console.info(`[VK save] stage=artwork candidates=${candidates} attempted=${attempted} received=${received} usable=${usable} written=${written} present=${prepared.artwork}`)
      }
      await publishTrack(filePaths[0], prepared.audio, deadline, source.format, prepared.stem)
      if (prepared.incomplete) return 'saved-with-incomplete-metadata'
      return prepared.artwork ? 'saved' : 'saved-without-artwork'
    } catch (error) {
      if (this.diagnoseMedia) console.info('[VK save] stage=write')
      throw error
    }
  }

  private resetMedia(): void {
    this.manifests.clear()
    this.directAudio.clear()
    this.directRedirects.clear()
    this.mediaDiagnostics.clear()
    this.page.abort()
    this.page = new AbortController()
  }

  private resize(): void {
    if (!this.view) return

    const [width, height] = this.window.getContentSize()
    this.view.setBounds({ x: 0, y: 0, width, height })
  }

  private async getSession(): Promise<Session> {
    this.mode ??= getVkSessionMode()
    const mode = await this.mode
    if (this.browserSession) return this.browserSession

    const partition = mode === 'persistent' ? `persist:${savedPartition}` : 'vk'
    const browserSession = session.fromPartition(partition, { cache: false })
    browserSession.webRequest.onBeforeRequest((request, callback) => {
      const redirectURL = request.resourceType === 'mainFrame' && getMusicHomeRedirect(request.url)
      if (redirectURL) {
        callback({ redirectURL })
        return
      }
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
          const origin = isMediaCdn ? 'cdn' : 'other'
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
