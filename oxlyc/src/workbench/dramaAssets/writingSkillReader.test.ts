import { expect, it, vi } from 'vitest'
import { readWritingSkillFiles } from './writingSkillReader'

const read = vi.hoisted(() => vi.fn())
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ dramaAssets: { readWritingSkillFile: read } }) }))
const skill = { id: 'writing-bound:' + 'a'.repeat(64), name: 'layout', fingerprint: 'a'.repeat(64), description: '' }
const input = { skill, projectId: 'poster', task: '制作一张海报', signal: new AbortController().signal }

it('uses the pinned package for each read, lists names without sending unrelated content, and preserves the final answer', async () => {
  const resources: Record<string, { text: string } | { entries: string[] }> = {
    'SKILL.md': { text: '从 layouts 选择一个适用的版式。' }, layouts: { entries: ['cover.md', 'other.md'] },
    'layouts/cover.md': { text: '窄版，左侧留白。' }, 'layouts/other.md': { text: 'NEVER_INCLUDE' },
  }
  read.mockReset().mockImplementation(async (_project, _id, path: string) => ({ path, ...resources[path] }))
  const send = vi.fn().mockResolvedValueOnce('{"readSkillFile":"layouts"}')
    .mockResolvedValueOnce('{"readSkillFile":["layouts/cover.md"]}').mockResolvedValueOnce('  成品\n')
  expect(await readWritingSkillFiles({ ...input, send })).toBe('  成品\n')
  expect(read.mock.calls).toEqual(['SKILL.md', 'layouts', 'layouts/cover.md'].map(p => ['poster', skill.id, p, undefined]))
  expect(send.mock.calls[0][0]).not.toContain('窄版')
  expect(send.mock.calls[2][0]).toContain('窄版')
  expect(send.mock.calls.flat().join('')).not.toContain('NEVER_INCLUDE')
})

it('stops when a session repeats a resource request without progress or reports an unsupported operation', async () => {
  read.mockReset().mockResolvedValue({ path: 'SKILL.md', text: '参照流程制作海报。' })
  const repeat = vi.fn().mockResolvedValue('{"readSkillFile":"SKILL.md"}')
  await expect(readWritingSkillFiles({ ...input, send: repeat })).rejects.toThrow('重复请求')
  expect(repeat).toHaveBeenCalledTimes(1)
  await expect(readWritingSkillFiles({ ...input, send: async () => '{"skillError":"需要运行排版脚本"}' })).rejects.toThrow('需要运行排版脚本')
})
