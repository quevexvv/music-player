import { once } from 'node:events'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { app, dialog, session, WebContentsView } from 'electron'
import type { BrowserWindow, Session } from 'electron'
import { vkCollectionMode } from '../../shared/vk-collections'
import type { VkCollectionMode, VkCollectionTarget } from '../../shared/vk-collections'
import { vkAddCurrentTrack, vkCaptureFailures, vkOpenCollection, vkReadTrack, vkReadTrackMembership, vkRemoveCurrentTrack } from '../../shared/vk-music'
import type { VkMusicCommand, VkMusicResult } from '../../shared/vk-music'
import { isVkTrackKey, vkAddTrackFailures, vkAddTrackResults, vkMusicChangedChannel } from '../../shared/vk-view'
import type { VkAddTrackResult, VkSaveResult, VkSessionMode, VkSessionNotice, VkTrackMembership, VkViewState } from '../../shared/vk-view'
import { decodeWebp } from './artwork'
import { mediaUrl } from './dash'
import { audioCdnDomains, directAudioUrl, readDirectTrack } from './direct-audio'
import { commandVkMusic, requestVkPage, unavailableMusic } from './music'
import { isAllowedVkNavigation, isVkMusicPage, vkMusicUrl } from './navigation'
import type { TrackResolutionStats } from './save-track'
import { publishTrack, readSnapshot, resolveDirectTrack, resolveTrack } from './save-track'
import { getVkSessionMode } from './session-protection'
import { prepareTrackExport } from './track-metadata'

const vkToolbarHeight = 156
const nativeToolbarHeight = 112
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
  private visible = false
  private nativeMode = false
  private siteUnavailable = false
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
  private readonly mixDiagnostics = new Set<string>()
  private page = new AbortController()
  private musicPage = new AbortController()
  private musicPoll?: ReturnType<typeof setTimeout>
  private lastMusic = ''
  private mixCommand?: Promise<VkMusicResult>

  constructor(private readonly window: BrowserWindow) {
    this.window.on('resize', () => this.resize())
    this.window.webContents.on('did-start-navigation', event => {
      if (event.isMainFrame && !event.isSameDocument) this.setVisible(false)
    })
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
      if (!event.isMainFrame || this.view !== view) return
      this.stopMusicObservation()
      if (!event.isSameDocument) {
        this.siteUnavailable = false
        this.resetMedia()
      }
    })
    view.webContents.on('did-navigate-in-page', (_event, _url, isMainFrame) => {
      if (isMainFrame && this.view === view) this.observeMusic()
    })
    view.webContents.on('dom-ready', () => {
      if (this.view === view) this.observeMusic()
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

    view.setVisible(this.visible)
    view.webContents.setAudioMuted(!this.playbackEnabled)
    this.view = view
    this.window.contentView.addChildView(view)
    this.resize()

    try {
      await this.loadMusicPage(view.webContents)
    } catch {
      if (this.view === view) {
        this.close()
        throw new Error('Could not open VK Music.')
      }
    }
  }

  async retry(): Promise<void> {
    const view = this.view
    if (!view || !this.visible) throw new Error('VK view is unavailable.')
    try {
      await this.loadMusicPage(view.webContents)
    } catch {
      if (this.view === view) this.reportSiteUnavailable()
      throw new Error('Could not reload VK Music.')
    }
  }

  setNativeMode(enabled: boolean): void {
    if (!this.view || !this.visible) throw new Error('VK view is unavailable.')
    this.nativeMode = enabled
    this.resize()
    this.observeMusic()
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

  setVisible(visible: boolean): void {
    this.visible = visible
    this.view?.setVisible(visible)
    if (visible) this.observeMusic()
    else this.stopMusicObservation()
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
    this.nativeMode = false
    this.siteUnavailable = false
    this.stopMusicObservation()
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

  state(): VkViewState {
    return { open: this.view !== undefined, nativeMode: this.nativeMode, playbackEnabled: this.playbackEnabled }
  }

  async music(command: VkMusicCommand): Promise<VkMusicResult> {
    const contents = this.view?.webContents
    if (this.siteUnavailable) return { ...unavailableMusic, failure: 'site-unavailable' }
    if (this.nativeMode) return { ...unavailableMusic, failure: 'no-view' }
    if (command === 'inspect') return commandVkMusic(contents, command, this.musicPage.signal)
    if (!this.visible) return { ...unavailableMusic, failure: 'no-view' }
    if (command === 'toggle-mix' && !this.playbackEnabled) return { ...unavailableMusic, failure: 'audio-inactive' }
    if (this.mixCommand) return { ...unavailableMusic, failure: 'loading' }
    const signal = this.musicPage.signal
    const pending = commandVkMusic(contents, command, signal)
    this.mixCommand = pending
    const result = await pending.finally(() => {
      if (this.mixCommand === pending) this.mixCommand = undefined
    })
    if (!signal.aborted && command === 'open-mix-settings' && result.state.mixSettingsOpen) contents?.focus()
    if (this.diagnoseMedia && result.failure && result.probe) {
      const { scopes, controls, labelled, icons, kinds } = result.probe
      const line = `[VK mix] command=${command} failure=${result.failure} scopes=${scopes} controls=${controls} labelled=${labelled} icons=${icons} kinds=${kinds.join(',') || 'none'}`
      if (!this.mixDiagnostics.has(line)) {
        if (this.mixDiagnostics.size >= 16) this.mixDiagnostics.clear()
        this.mixDiagnostics.add(line)
        console.info(line)
      }
    }
    return result
  }

  private publishMusic(result: VkMusicResult | undefined): void {
    const key = result ? JSON.stringify(result) : ''
    if (key === this.lastMusic || this.window.isDestroyed() || this.window.webContents.isDestroyed()) return
    this.lastMusic = key
    this.window.webContents.send(vkMusicChangedChannel, result)
  }

  private stopMusicObservation(): void {
    this.musicPage.abort()
    this.musicPage = new AbortController()
    this.mixCommand = undefined
    clearTimeout(this.musicPoll)
    this.publishMusic(undefined)
  }

  private observeMusic(): void {
    this.stopMusicObservation()
    const contents = this.view?.webContents
    if (!contents || !this.visible) return
    if (this.siteUnavailable) {
      this.publishMusic({ ...unavailableMusic, failure: 'site-unavailable' })
      return
    }
    if (this.nativeMode) return
    const { signal } = this.musicPage
    const refresh = async () => {
      const snapshot = await commandVkMusic(contents, 'inspect', signal)
      if (signal.aborted) return
      this.publishMusic(snapshot)
      this.musicPoll = setTimeout(() => void refresh(), 1000)
    }
    void refresh()
  }

  private reportSiteUnavailable(): void {
    if (this.siteUnavailable) return
    this.siteUnavailable = true
    this.observeMusic()
  }

  async trackMembership(): Promise<VkTrackMembership | undefined> {
    if (!this.visible || !this.view || this.nativeMode || this.siteUnavailable) return undefined
    const signal = this.page.signal
    const reply = await requestVkPage(this.view.webContents, vkReadTrackMembership, { signal })
    if (signal.aborted || !this.visible || !reply || typeof reply !== 'object') return undefined
    if ('added' in reply && typeof reply.added === 'boolean' && 'trackKey' in reply && isVkTrackKey(reply.trackKey)) {
      return { added: reply.added, trackKey: reply.trackKey }
    }
  }

  async openCollection(collection: VkCollectionTarget): Promise<VkCollectionMode> {
    const contents = this.view?.webContents
    if (!contents || !this.visible || this.nativeMode || this.siteUnavailable) return 'unavailable'
    const signal = this.page.signal
    const mode = vkCollectionMode(await requestVkPage(contents, vkOpenCollection, { collection, signal }))
    if (!this.visible || signal.aborted) return 'unavailable'
    if (mode !== 'unavailable') contents.focus()
    return mode
  }

  async changeTrackMembership(trackKey?: string): Promise<VkAddTrackResult> {
    if (!this.visible || !this.view || this.nativeMode || this.siteUnavailable) return 'unavailable'
    const signal = this.page.signal
    const reply = await requestVkPage(this.view.webContents, trackKey ? vkRemoveCurrentTrack : vkAddCurrentTrack, { trackKey, signal })
    if (signal.aborted) return 'unconfirmed'
    if (this.diagnoseMedia && reply && typeof reply === 'object' && 'failure' in reply) {
      const failure = vkAddTrackFailures.find(reason => reason === reply.failure)
      if (failure) console.info(`[VK add] failure=${failure}`)
    }
    return vkAddTrackResults.find(result => result === reply) ?? 'unavailable'
  }

  async saveTrack(): Promise<VkSaveResult> {
    const contents = this.view?.webContents
    const browserSession = this.browserSession
    if (!contents || !browserSession || this.nativeMode || this.siteUnavailable) return 'unavailable'
    const signal = this.page.signal
    const capture = await requestVkPage(contents, vkReadTrack, { signal })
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
    this.mixDiagnostics.clear()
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
    const y = this.nativeMode ? nativeToolbarHeight : vkToolbarHeight
    this.view.setBounds({ x: 0, y, width, height: Math.max(0, height - y) })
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
