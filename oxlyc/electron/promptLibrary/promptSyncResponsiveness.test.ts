import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getAppPath: () => process.cwd() } }))
import { resetUserPromptCache, syncSharedPrompts } from './userPromptStore'

it('keeps the main event loop responsive while importing a large video', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-responsive-test-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'))
  let ticks = 0
  let maxGap = 0
  let previous = performance.now()
  let timer: ReturnType<typeof setInterval> | undefined
  try {
    const block = Buffer.alloc(1024 * 1024, 0x5a)
    const hash = crypto.createHash('sha256')
    const source = path.join(root, 'video.tmp')
    const fd = fs.openSync(source, 'w')
    try { for (let index = 0; index < 128; index++) { fs.writeSync(fd, block); hash.update(block) } }
    finally { fs.closeSync(fd) }
    const sha256 = hash.digest('hex')
    fs.mkdirSync(path.join(root, 'media'))
    fs.renameSync(source, path.join(root, 'media', `${sha256}.mp4`))
    const bundle = path.join(root, 'prompts.json')
    fs.writeFileSync(bundle, JSON.stringify({ schema: 'oxlyc-prompt-bundle/v2', prompts: [{
      id: `shared-${'c'.repeat(24)}`, title: 'Isolated video', prompt: 'Test', promptType: 'video', tags: [],
      cover: { file: `media/${sha256}.mp4`, sha256, bytes: 128 * 1024 * 1024, type: 'video' }, referenceImages: [],
    }] }))
    previous = performance.now()
    timer = setInterval(() => { const now = performance.now(); maxGap = Math.max(maxGap, now - previous); previous = now; ticks++ }, 5)
    const start = performance.now()
    const result = await syncSharedPrompts(bundle)
    clearInterval(timer)
    const elapsed = performance.now() - start
    console.info(JSON.stringify({ mediaMiB: 128, elapsedMs: Math.round(elapsed), heartbeatTicks: ticks, maxGapMs: Math.round(maxGap) }))
    expect(result.added).toBe(1)
    expect(ticks).toBeGreaterThan(3)
  } finally {
    if (timer) clearInterval(timer)
    resetUserPromptCache(); vi.unstubAllEnvs()
    if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('prompt-responsive-test-')) {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    }
  }
}, 30_000)
