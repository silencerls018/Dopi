import { Worker } from 'node:worker_threads'

// Keep the synchronous parts of legacy OLE decoding off Electron's main thread.
const decodeWord = String.raw`
const { parentPort, workerData } = require('node:worker_threads')
const WordExtractor = require(workerData.modulePath)
new WordExtractor().extract(Buffer.from(workerData.bytes)).then(document => {
  const body = document.getBody({ filterUnicode: false })
  const boxes = document.getTextboxes({ filterUnicode: false, includeHeadersAndFooters: false })
  parentPort.postMessage([body, boxes].filter(part => part.trim()).join('\n\n'))
}).catch(() => parentPort.postMessage(null))
`

export async function extractLegacyWordText(bytes: Buffer): Promise<string> {
  const worker = new Worker(decodeWord, {
    eval: true,
    workerData: { modulePath: require.resolve('word-extractor'), bytes },
    resourceLimits: { maxOldGenerationSizeMb: 128 },
  })
  const unreadable = '无法读取旧版 Word 剧本。请检查文件是否损坏或加密，也可以另存为 DOCX 后导入。'
  let timeout: NodeJS.Timeout | undefined
  try {
    return await new Promise<string>((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('旧版 Word 剧本读取超时。请另存为 DOCX 后导入。')), 20_000)
      worker.once('message', (result: unknown) => {
        if (typeof result === 'string') resolve(result)
        else reject(new Error(unreadable))
      })
      worker.once('error', () => reject(new Error(unreadable)))
      worker.once('exit', () => reject(new Error(unreadable)))
    })
  } finally {
    clearTimeout(timeout)
    void worker.terminate()
  }
}
