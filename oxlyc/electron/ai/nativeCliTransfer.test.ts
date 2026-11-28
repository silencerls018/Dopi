import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { observeCliTransfers } from './nativeCliTransfer'

it('reports the actual vendor archive bytes, then returns to installation when the file is complete', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dopi-transfer-test-'))
  const directory = path.join(root, 'official-download')
  const archive = path.join(directory, 'client.zip')
  const emit = vi.fn()
  const size = vi.fn(async () => 100)
  const stop = observeCliTransfers(root, emit, size)
  try {
    await fs.mkdir(directory)
    await fs.writeFile(archive, Buffer.alloc(25))
    await vi.waitFor(() => expect(emit).toHaveBeenCalledWith({ phase: 'downloading', bytes: 25, total: 100 }), { timeout: 3000 })
    await fs.appendFile(archive, Buffer.alloc(75))
    await vi.waitFor(() => expect(emit).toHaveBeenLastCalledWith({ phase: 'installing' }), { timeout: 3000 })
    expect(size).toHaveBeenCalledExactlyOnceWith('client.zip')
  } finally { stop(); await fs.rm(root, { recursive: true, force: true }) }
})
