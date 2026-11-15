import { realpath } from 'node:fs/promises'
import process from 'node:process'
import { fileURLToPath, URL } from 'node:url'
import { FuseState, FuseV1Options, FuseVersion, flipFuses, getCurrentFuseWire } from '@electron/fuses'
import executable from 'electron'

if (process.platform === 'linux' && !process.env.ELECTRON_OVERRIDE_DIST_PATH) {
  const localExecutable = fileURLToPath(new URL('../node_modules/electron/dist/electron', import.meta.url))
  if (executable !== localExecutable || await realpath(localExecutable) !== localExecutable) {
    throw new Error('Electron preparation requires the local npm executable.')
  }

  const fuse = FuseV1Options.EnableCookieEncryption
  const state = await getCurrentFuseWire(executable)
  if (state[fuse] !== FuseState.ENABLE) {
    await flipFuses(executable, { version: FuseVersion.V1, [fuse]: true })
  }
}
