import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { explainAgentErrorChinese } from './agentErrorExplanation'
import { AgentErrorText } from './AgentErrorText'

describe('bilingual agent diagnostics', () => {
  it('preserves the original before a visible Chinese explanation', () => {
    const original = 'could not complete t_bcfca1af (unknown id, stale run, or already terminal)'
    const html = renderToStaticMarkup(createElement(AgentErrorText, { error: original }))
    expect(html).toContain(original)
    expect(html.indexOf(original)).toBeLessThan(html.indexOf('中文说明：'))
    expect(html).not.toContain('<details')
    expect(html).toContain('仅凭这条报错无法区分')
  })
  it.each([
    ['BLOCKED: Command flagged as dangerous but single-query mode (-q) runs without a user present', '安全检查'],
    ['This response_format type is unavailable now', '不等于主任务失败'],
    ['sqlite3.OperationalError: no such column: metadata', '不存在的字段'],
    ['request timed out', '超时'],
    ['HTTP 429 Too Many Requests', '请求频率'],
    ['AuthenticationError: invalid_api_key', '身份验证失败'],
    ['ECONNREFUSED', '连接被拒绝'],
  ])('explains %s without another model call', (original, chinese) => {
    expect(explainAgentErrorChinese(original)).toContain(chinese)
  })
  it('does not invent a cause for an unknown error or duplicate a Chinese message', () => {
    expect(explainAgentErrorChinese('Unexpected widget failure')).toContain('暂未匹配')
    expect(explainAgentErrorChinese('任务提交失败，请检查权限')).toBeNull()
    expect(explainAgentErrorChinese('')).toBeNull()
  })
  it('safely renders markup in an error as text', () => {
    const html = renderToStaticMarkup(createElement(AgentErrorText, { error: '<script>alert(1)</script>' }))
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
  })
})
