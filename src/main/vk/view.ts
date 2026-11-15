import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { app, session, WebContentsView } from 'electron'
import type { BrowserWindow, Session } from 'electron'
import type { VkMusicCommand, VkMusicResult } from '../../shared/vk-music'
import type { VkSessionMode, VkSessionNotice } from '../../shared/vk-view'
import { commandVkMusic } from './music'
import { isAllowedVkNavigation, vkMusicUrl } from './navigation'
import { getVkSessionMode } from './session-protection'

export const vkToolbarHeight = 64
const savedPartition = 'vk-protected'

export class VkView {
  private view?: WebContentsView
  private browserSession?: Session
  private mode?: Promise<VkSessionMode>
  private openRequest = 0
  private clearingSession?: Promise<VkSessionNotice | void>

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
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

    this.view = view
    this.window.contentView.addChildView(view)
    this.resize()

    try {
      await view.webContents.loadURL(vkMusicUrl)
    } catch {
      if (this.view === view) {
        this.close()
        throw new Error('Could not open VK Music.')
      }
    }
  }

  close(): void {
    this.openRequest++
    if (!this.view) return

    const view = this.view
    this.view = undefined
    this.window.contentView.removeChildView(view)
    if (!view.webContents.isDestroyed()) view.webContents.close()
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
    browserSession.setPermissionCheckHandler(() => false)
    browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    browserSession.on('will-download', (event) => event.preventDefault())
    this.browserSession = browserSession
    return browserSession
  }
}
