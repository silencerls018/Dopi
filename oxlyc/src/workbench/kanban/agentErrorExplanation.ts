/** Display-only explanations. Never send these back to an agent or infer task status. */
export function explainAgentErrorChinese(original: string): string | null {
  const text = original.trim()
  if (!text) return null
  if (/could not complete\b/i.test(text)) {
    return '无法提交任务完成结果：任务编号不存在、运行记录已过期，或任务已经结束。仅凭这条报错无法区分；请核对任务状态及成果是否已提交。'
  }
  if (/BLOCKED:/i.test(text) && /single-query mode|without a user present/i.test(text)) {
    return '安全检查拦截了这次工具操作：后台运行时无人确认，不能执行需要审批的命令。这不代表整个任务失败，需查看后续是否通过其他允许的方式完成。'
  }
  if (/response_format.*unavailable|unsupported.*response_format/is.test(text)) {
    return '模型接口不支持本次请求的输出格式。需查看后续重试结果；如果发生在标题生成阶段，不等于主任务失败。'
  }
  if (/no such column:/i.test(text)) {
    return '数据库查询失败：查询使用了数据库中不存在的字段，需要核对实际表结构和查询语句；这条错误本身不表示数据库已损坏。'
  }
  if (/no such table:/i.test(text)) {
    return '数据库查询失败：找不到指定的数据表，请核对数据库文件和表名是否正确。'
  }
  if (/timed?\s*out|timeout|ETIMEDOUT/i.test(text)) {
    return '请求或工具执行超时：未在规定时间内完成。仅凭超时不能判断服务是否停止，请查看后续重试或连接状态。'
  }
  if (/rate.?limit|too many requests|\b429\b/i.test(text)) {
    return '服务限制了请求频率或额度，请检查服务额度及后续重试结果。'
  }
  if (/invalid.?api.?key|authentication.?error|\b401\b/i.test(text)) {
    return '服务身份验证失败，请检查当前服务的 API 密钥或登录状态。'
  }
  if (/permission denied|access denied|\b403\b/i.test(text)) {
    return '访问被拒绝：当前身份没有执行此操作的权限，请核对服务或文件访问权限。'
  }
  if (/ECONNREFUSED|connection refused/i.test(text)) {
    return '连接被拒绝：目标地址没有接受连接，请核对服务是否启动以及地址、端口是否正确。'
  }
  if (/JSONDecodeError|invalid json|JSON parse error/i.test(text)) {
    return 'JSON 数据解析失败：返回或提交的数据不符合要求的格式，需要检查原始内容。'
  }
  // Already-Chinese messages need no duplicate generic explanation.
  if (/[\u3400-\u9fff]/u.test(text)) return null
  return '这条错误暂未匹配到中文原因说明，不能仅凭它判断整个任务是否失败；请结合上方原文及后续执行结果排查。'
}
