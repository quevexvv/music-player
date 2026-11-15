import { FuseState, FuseV1Options, getCurrentFuseWire } from '@electron/fuses'
import { safeStorage } from 'electron'
import type { VkSessionMode } from '../../shared/vk-view'

export async function getVkSessionMode(): Promise<VkSessionMode> {
  if (process.platform !== 'linux') return 'temporary'

  try {
    const fuses = await getCurrentFuseWire(process.execPath)
    if (fuses[FuseV1Options.EnableCookieEncryption] !== FuseState.ENABLE ||
      safeStorage.getSelectedStorageBackend() !== 'gnome_libsecret') {
      return 'temporary'
    }

    const marker = 'vk-music-storage-check'
    const encrypted = await safeStorage.encryptStringAsync(marker)
    // Chromium uses v11 for the Linux keyring and v10 for its fallback.
    if (encrypted.toString('ascii', 0, 3) !== 'v11') return 'temporary'

    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(encrypted)
    return !shouldReEncrypt && result === marker ? 'persistent' : 'temporary'
  } catch {
    return 'temporary'
  }
}
