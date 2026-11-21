import type { WebContents } from 'electron'

export async function decodeWebp(contents: WebContents, data: Buffer): Promise<Buffer | null> {
  // Decode in the sandboxed application renderer with Chromium's built-in image support.
  const png: unknown = await contents.executeJavaScript(`
    (async encoded => {
      const bytes = Uint8Array.fromBase64(encoded)
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }))
      try {
        const scale = Math.min(1, 512 / Math.max(image.width, image.height))
        const canvas = new OffscreenCanvas(Math.max(1, Math.round(image.width * scale)),
          Math.max(1, Math.round(image.height * scale)))
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
        return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
      } finally {
        image.close()
      }
    })(${JSON.stringify(data.toString('base64'))})
  `)
  return ArrayBuffer.isView(png) && png.byteLength <= 2 * 1024 * 1024
    ? Buffer.from(new Uint8Array(png.buffer, png.byteOffset, png.byteLength))
    : null
}
