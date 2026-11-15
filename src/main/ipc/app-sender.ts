import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'

export function validateAppSender(event: IpcMainInvokeEvent, window: BrowserWindow, rendererUrl: string): void {
  const frame = event.senderFrame
  if (event.sender !== window.webContents ||
    !frame || frame !== window.webContents.mainFrame || frame.url !== rendererUrl) {
    throw new Error('Invalid application command sender.')
  }
}
