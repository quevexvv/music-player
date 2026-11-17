import { once } from 'node:events'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { app, dialog, session, WebContentsView } from 'electron'
import type { BrowserWindow, Session } from 'electron'
import { vkReadTrack } from '../../shared/vk-music'
import type { VkMusicCommand, VkMusicResult } from '../../shared/vk-music'
import type { VkSaveResult, VkSessionMode, VkSessionNotice } from '../../shared/vk-view'
import { mediaUrl } from './dash'
import { commandVkMusic, requestVkPage } from './music'
import { isAllowedVkNavigation, isVkMusicPage, vkMusicUrl } from './navigation'
import { publishTrack, readSnapshot, resolveTrack } from './save-track'
import { getVkSessionMode } from './session-protection'

const vkToolbarHeight = 112
const savedPartition = 'vk-protected'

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
    const snapshot = readSnapshot(await requestVkPage(contents, vkReadTrack))
    const manifests = [...this.manifests].reverse()
    if (!snapshot || !manifests.length || signal.aborted) return 'unavailable'

    const { canceled, filePaths } = await dialog.showOpenDialog(this.window, {
      title: 'Выбрать папку для трека',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (canceled || !filePaths[0]) return 'canceled'
    signal.throwIfAborted()
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(45_000)])
    const audio = await resolveTrack(browserSession.fetch.bind(browserSession), manifests, snapshot, deadline)
    if (!audio) return 'unavailable'
    await publishTrack(filePaths[0], audio, deadline)
    return 'saved'
  }

  private resetMedia(): void {
    this.manifests.clear()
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
    browserSession.webRequest.onResponseStarted({ urls: ['https://*.okcdn.ru/*'] }, (response) => {
      const contents = this.view?.webContents
      if (!contents || response.webContentsId !== contents.id || !isVkMusicPage(contents.getURL()) ||
        response.method !== 'GET' || response.statusCode !== 200 || !mediaUrl(response.url)) return
      const mime = Object.entries(response.responseHeaders ?? {})
        .find(([name]) => name.toLowerCase() === 'content-type')?.[1][0]?.split(';')[0].trim().toLowerCase()
      if (mime !== 'application/dash+xml') return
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
