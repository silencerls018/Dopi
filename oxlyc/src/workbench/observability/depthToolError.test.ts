import { describe, expect, it } from 'vitest'
import { classifyGenerationError } from './classifyError'

describe('local depth tool download errors', () => {
  it.each([
    '下载服务器返回 HTTP 404',
    "Error invoking remote method 'depth': Error: 深度视频工具包下载失败（HTTP 404）\n下载地址：https://example.com/tool.zip",
  ])('reports a missing package without provider or model advice: %s', (message) => {
    const report = classifyGenerationError(message)
    expect(report.reason).toContain('404')
    expect(report.hint).toContain('工具包')
    expect(report.hint).not.toMatch(/额度|服务商|换.*模型/)
    expect(report.primary).toBe('retry')
    expect(report.secondary).toBe(report.primary)
    expect(report.raw).toBe(message)
  })
  it('keeps transient package failures distinct from a missing release', () => {
    expect(classifyGenerationError('深度视频工具包下载失败（HTTP 503）').hint).toContain('连接')
    expect(classifyGenerationError('provider HTTP 404').hint).not.toContain('工具包')
  })
})
