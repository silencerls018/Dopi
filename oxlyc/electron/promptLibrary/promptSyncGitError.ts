import { sanitizePortableRuntimeDiagnosticText } from '../ai/hermes/portable/diagnostics'

export function formatPromptSyncGitError(command: string, stderr: string): string {
  const phase = command === 'fetch' ? '拉取' : command === 'push' ? '推送' : '准备'
  const safe = sanitizePortableRuntimeDiagnosticText(stderr)
  const lines = safe.split(/\r?\n/).map(line => line.trim())
    .filter(line => line && !/^(?:remote:\s*)?(?:trace-id|(?:access[_-]?)?token)\s*:/i.test(line)
      && line !== 'remote:')
  // The first server lines explain failures such as expired credentials; the
  // former tail-only truncation hid that reason behind a generic HTTP 400.
  const detail = lines.slice(0, 8).join(' ').slice(0, 1200)
  const hint = /Your Credentials have Expired|访问凭证已经过期/i.test(safe)
    ? '本次请求使用的 Git 凭据已过期，请检查仓库的 Git 登录配置。' : ''
  return `Git ${phase}失败：${hint}${detail || 'Git 未返回错误详情。'}`
}
