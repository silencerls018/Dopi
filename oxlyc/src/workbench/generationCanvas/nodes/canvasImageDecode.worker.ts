// Renderer-only previews. Original asset URLs and dimensions stay unchanged.
type DecodeRequest = { kind: 'decode'; id: number; url: string; width: number; credentials: RequestCredentials } | { kind: 'cancel'; id: number }
const scope = globalThis as unknown as { onmessage: (event: MessageEvent<DecodeRequest>) => void; postMessage: (value: unknown, transfer?: Transferable[]) => void }
const requests = new Map<number, AbortController>()
scope.onmessage = (event) => {
  const request = event.data
  if (request.kind === 'cancel') { requests.get(request.id)?.abort(); return }
  void decode(request)
}
async function decode(request: Extract<DecodeRequest, { kind: 'decode' }>) {
  const controller = new AbortController()
  requests.set(request.id, controller)
  const timeout = setTimeout(() => controller.abort(), 15000)
  let original: ImageBitmap | undefined
  let preview: ImageBitmap | undefined
  try {
    const response = await fetch(request.url, { signal: controller.signal, credentials: request.credentials })
    if (!response.ok) throw new Error(`Image HTTP ${response.status}`)
    const blob = await response.blob()
    // Preserve animated GIF/APNG/WebP and vector behavior through the native image path.
    const header = new Uint8Array(await blob.slice(0, 65536).arrayBuffer())
    const text = new TextDecoder('latin1').decode(header)
    if (/image\/(gif|svg\+xml|apng)/i.test(blob.type) || text.includes('acTL') || text.slice(0, 4) === 'RIFF' && text.includes('ANIM')) throw new Error('Native image format')
    controller.signal.throwIfAborted()
    original = await createImageBitmap(blob)
    // createImageBitmap itself is not abortable. Avoid allocating a second bitmap
    // when the card/project left while the original was decoding.
    controller.signal.throwIfAborted()
    const naturalWidth = original.width, naturalHeight = original.height
    const ratio = Math.min(1, request.width / naturalWidth, 4096 / naturalHeight)
    if (ratio < 1) preview = await createImageBitmap(original, { resizeWidth: Math.max(1, Math.round(naturalWidth * ratio)), resizeHeight: Math.max(1, Math.round(naturalHeight * ratio)), resizeQuality: 'high' })
    else { preview = original; original = undefined }
    if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError')
    scope.postMessage({ id: request.id, bitmap: preview, naturalWidth, naturalHeight }, [preview])
    preview = undefined
  } catch (error) {
    scope.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error) })
  } finally {
    original?.close()
    preview?.close()
    requests.delete(request.id)
    clearTimeout(timeout)
  }
}
export {}
