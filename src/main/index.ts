import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, protocol, session } from 'electron'
import { mkdir } from 'node:fs/promises'
import { libraryChangedChannel } from '../shared/library'
import { localAudioScheme } from '../shared/local-track'
import { registerLibrary } from './ipc/library'
import { LocalLibrary } from './library/library'
import { registerLocalTrack } from './ipc/local-track'
import { registerVkView } from './ipc/vk-view'
import { LocalTrackRegistration } from './library/local-track'
import { registerAppearance } from './storage/appearance'
import { registerLocalAudio } from './protocols/local-audio'
import { VkView } from './vk/view'

protocol.registerSchemesAsPrivileged([{
  scheme: localAudioScheme,
  privileges: { standard: true, secure: true, stream: true },
}])

async function createWindow(): Promise<void> {
  const rendererFile = join(__dirname, '../renderer/index.html')
  const devUrl = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
  const rendererUrl = devUrl ? new URL(devUrl) : pathToFileURL(rendererFile)
  if (devUrl && (rendererUrl.protocol !== 'http:' || rendererUrl.hostname !== '127.0.0.1' ||
    rendererUrl.username || rendererUrl.password)) {
    throw new Error('The development renderer must use loopback HTTP.')
  }

  const window = new BrowserWindow({
    width: 960,
    height: 640,
    minWidth: 560,
    webPreferences: {
      preload: join(__dirname, '../preload/app.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  })

  window.setMenu(null)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-frame-navigate', (event) => event.preventDefault())
  window.webContents.on('will-redirect', (event) => event.preventDefault())
  const tracks = new LocalTrackRegistration(join(app.getPath('userData'), 'local-track.json'))
  const profile = app.getPath('userData')
  await mkdir(profile, { recursive: true })
  const library = new LocalLibrary(profile, () => {
    if (!window.webContents.isDestroyed()) window.webContents.send(libraryChangedChannel)
  })
  registerLocalAudio(session.defaultSession, tracks, library)
  registerLibrary(window, rendererUrl.href, library)
  registerAppearance(window, rendererUrl.href, join(profile, 'appearance.json'))
  window.once('closed', () => library.close())
  registerLocalTrack(window, rendererUrl.href, tracks, () => library.database.selectSingleFile())
  registerVkView(window, rendererUrl.href, new VkView(window))

  await window.loadURL(rendererUrl.href)
}

if (process.platform === 'linux' && !app.commandLine.hasSwitch('password-store')) {
  app.commandLine.appendSwitch('password-store', 'gnome-libsecret')
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    const window = BrowserWindow.getAllWindows()[0]
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  void app.whenReady().then(createWindow).catch(() => {
    console.error('Could not load the local application.')
    app.exit(1)
  })
  app.on('window-all-closed', () => app.quit())
} else {
  app.quit()
}
