import { pathToFileURL } from 'node:url'
import path from 'node:path'

type PdfTextItem = { str?: string; hasEOL?: boolean }
type PdfPage = { getTextContent(): Promise<{ items: PdfTextItem[] }>; cleanup(): void }
type PdfTask = { promise: Promise<{ numPages: number; getPage(n: number): Promise<PdfPage> }>; destroy(): Promise<void> }
type PdfModule = { getDocument(options: Record<string, unknown>): PdfTask }

// tsc emits CommonJS. Preserve native ESM import, and retain a literal require.resolve
// so packaging/runtime-dependencies.mjs includes this production dependency.
const nativeImport = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<PdfModule>
let modulePromise: Promise<PdfModule> | undefined

export async function extractPdfText(bytes: Buffer, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted()
  const pdf = await (modulePromise ??= nativeImport(pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href))
  signal?.throwIfAborted()
  const resources = path.dirname(require.resolve('pdfjs-dist/package.json')).replace(/\\/g, '/')
  const task = pdf.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: false, disableFontFace: true,
    cMapUrl: `${resources}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${resources}/standard_fonts/`, useWorkerFetch: false })
  const cancel = () => { void task.destroy().catch(() => {}) }
  signal?.addEventListener('abort', cancel, { once: true })
  const pages: string[] = []
  let characters = 0
  try {
    const document = await task.promise
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      signal?.throwIfAborted()
      const page = await document.getPage(pageNumber)
      try {
        const content = await page.getTextContent()
        const text = content.items.map(item => typeof item.str === 'string' ? `${item.str}${item.hasEOL ? '\n' : ' '}` : '').join('').trim()
        if (text) {
          characters += text.length
          if (characters > 20_000_000) throw new Error('PDF 可提取文本超过读取上限，请拆分文档后附加')
          pages.push(`--- 第 ${pageNumber} 页 ---\n${text}`)
        }
      } finally { page.cleanup() }
    }
    signal?.throwIfAborted()
    return pages.join('\n\n')
  } finally {
    signal?.removeEventListener('abort', cancel)
    await task.destroy()
  }
}
