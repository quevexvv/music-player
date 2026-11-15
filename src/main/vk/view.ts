import { join } from 'node:path'
import { session, WebContentsView } from 'electron'
import type { BrowserWindow, Session } from 'electron'
import { isAllowedVkNavigation, vkMusicUrl } from './navigation'

export const vkToolbarHeight = 64

export class VkView {
  private view?: WebContentsView
  private browserSession?: Session

  constructor(private readonly window: BrowserWindow) {
    this.window.on('resize', () => this.resize())
    this.window.on('close', () => this.close())
  }

  async open(): Promise<void> {
    if (this.view) return

    const view = new WebContentsView({
      webPreferences: {
        session: this.getSession(),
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
    if (!this.view) return

    const view = this.view
    this.view = undefined
    this.window.contentView.removeChildView(view)
    if (!view.webContents.isDestroyed()) view.webContents.close()
  }

  async logout(): Promise<void> {
    this.close()
    await this.browserSession?.clearData()
  }

  private resize(): void {
    if (!this.view) return

    const [width, height] = this.window.getContentSize()
    this.view.setBounds({ x: 0, y: vkToolbarHeight, width, height: Math.max(0, height - vkToolbarHeight) })
  }

  private getSession(): Session {
    if (this.browserSession) return this.browserSession

    const browserSession = session.fromPartition('vk', { cache: false })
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
