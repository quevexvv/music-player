import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'

const devStyleNonce = randomBytes(16).toString('base64')

export default defineConfig({
  main: {},
  preload: {
    build: {
      rollupOptions: {
        input: {
          app: resolve('src/preload/app.ts'),
          vk: resolve('src/preload/vk.ts'),
        },
      },
    },
  },
  renderer: {
    base: './',
    esbuild: { jsx: 'automatic' },
    server: { host: '127.0.0.1' },
    plugins: [{
      name: 'renderer-style-nonce',
      apply: 'serve',
      config() {
        return { html: { cspNonce: devStyleNonce } }
      },
      transformIndexHtml(html) {
        return html.replace("style-src 'self';", `style-src 'self' 'nonce-${devStyleNonce}';`)
      },
    }],
  },
})
