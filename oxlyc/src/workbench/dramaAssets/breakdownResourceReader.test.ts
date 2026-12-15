import { describe, expect, it, vi } from 'vitest'
import { breakdownPageSize, pageEnd, withBreakdownResources } from './breakdownResourceReader'

describe('per-unit breakdown material delivery', () => {
  it.each([false, true])('preserves source at page boundaries and waits for every page, history=%s', async hasHistory => {
    const text = '甲'.repeat(breakdownPageSize - 1) + '🎬' + '乙'.repeat(breakdownPageSize) + '最后一句'
    const end = pageEnd(text, 0)
    const path = 'source/current.txt'
    const task = '本段原文：' + text.slice(0, end)
    const send = vi.fn(async (_msg: string) => '最终工作稿')
    send.mockResolvedValueOnce(JSON.stringify({ readBreakdownResource: path }))
    expect(await withBreakdownResources({ task, resources: { [path]: text }, required: new Map([[path, end]]), send, hasHistory })).toBe('最终工作稿')
    const [first, second, third] = send.mock.calls.map(([msg]) => msg)
    expect(first).not.toContain('最后一句')
    expect(second).toContain('🎬')
    expect(third).toContain('最后一句')
    expect(third.includes(task)).toBe(!hasHistory)
    expect(third.includes('🎬')).toBe(!hasHistory)
  })

  it('only returns explicitly requested materials and rejects an unknown or exhausted path', async () => {
    const resources = { 'SKILL.md': '技能正文', identity: '身份资料' }
    const request = JSON.stringify({ readBreakdownResource: 'identity' })
    const send = vi.fn(async (_msg: string) => request)
    await expect(withBreakdownResources({ task: '拆解本段', resources, send })).rejects.toThrow('完整提供')
    expect(send.mock.calls[0][0]).not.toContain('身份资料')
    expect(send.mock.calls[1][0]).toContain('身份资料')
    expect(send.mock.calls[1][0]).not.toContain('技能正文')
    for (const path of ['../private', 'constructor']) {
      await expect(withBreakdownResources({ task: '', resources, send: async () => JSON.stringify({ readBreakdownResource: path }) })).rejects.toThrow('没有该资料')
    }
  })

  it('cancels before another turn can disclose requested files', async () => {
    const controller = new AbortController()
    const send = vi.fn(async () => { controller.abort(); return '{"readBreakdownResource":"SKILL.md"}' })
    await expect(withBreakdownResources({ task: '拆解', resources: { 'SKILL.md': '正文' }, send, signal: controller.signal })).rejects.toThrow()
    expect(send).toHaveBeenCalledTimes(1)
  })
})
