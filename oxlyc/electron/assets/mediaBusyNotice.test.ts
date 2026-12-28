import path from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { mediaBusyNotice } from './mediaBusyNotice'

const query = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ execFile: query }))

const file = path.resolve("片段 (1) ' $test.mp4")
const locked = { code: 'EBUSY', syscall: 'rename', path: file }
const output = (...names: string[]) => names.map((name, i) =>
  process.platform === 'win32' ? name + '\r\n' : `p${i + 1}\nc${name}\n`).join('')

beforeEach(() => { query.mockReset() })

it('reports a single app once and keeps the filename out of script text', async () => {
  query.mockImplementation((_exe, _args, _options, done) => done(null, output('JianyingPro', 'JianyingPro')))
  const results = await Promise.all([mediaBusyNotice(locked, true), mediaBusyNotice(locked, true)])
  expect(query).toHaveBeenCalledTimes(1)
  expect(results[0]).toEqual({ error: 'file-busy', operation: 'rename', app: 'JianyingPro' })
  expect(results[1]).toEqual(results[0])
  const [, args, options] = query.mock.calls[0]
  if (process.platform === 'win32') {
    expect(args.join(' ')).not.toContain(file)
    expect(options.env.DOPI_BUSY_FILE).toBe(file)
  } else expect(args.slice(-2)).toEqual(['--', file])
})

it.each([output(), output('Player', 'Editor'), output('/path/to/editor'), output('x'.repeat(25))])(
  'omits missing, ambiguous or unsuitable app names (%j)', async stdout => {
    query.mockImplementation((_exe, _args, _options, done) => done(null, stdout))
    expect(await mediaBusyNotice({ ...locked, syscall: 'unlink' }, true)).toEqual({ error: 'file-busy', operation: 'move' })
  })

it('keeps a generic notice when the lookup is unavailable', async () => {
  query.mockImplementation((_exe, _args, _options, done) => done(new Error('timeout')))
  expect(await mediaBusyNotice(locked, false)).toEqual({ error: 'file-busy', operation: 'rename' })
})

it('preserves other errors and never probes for those', async () => {
  const denied = { ...locked, code: 'EACCES' }
  await expect(mediaBusyNotice(denied, false)).rejects.toBe(denied)
  expect(query).not.toHaveBeenCalled()
})
