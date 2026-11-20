import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'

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
  },
})
