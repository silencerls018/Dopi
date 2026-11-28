import { describe, expect, it } from 'vitest'
import { localizeTurnFailureNotice } from '../../hermes-embed/embed/turn-failure-notice.ts'

describe('Hermes system failure notice display', () => {
  it('renders both durable system notices in Chinese', () => {
    expect(localizeTurnFailureNotice('Your request was not processed. Send it again if you still want me to carry it out.')).toContain('请求未能完成')
    expect(localizeTurnFailureNotice('This turn did not complete. Some actions may already have run; verify their effects before resending.')).toContain('部分操作可能已执行')
  })
  it('preserves ordinary English answers, quoted notices and the concrete provider error', () => {
    for (const text of ['Hello, here is the render.', 'Quoted: This turn did not complete. Some actions may already have run; verify their effects before resending.',
      'WorkBuddy 回复格式在超时前仍未通过校验：WorkBuddy 工具响应缺少 content 或 tool_calls']) expect(localizeTurnFailureNotice(text)).toBe(text)
  })
})
