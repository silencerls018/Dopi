function valueType(value: unknown) {
  if (value === undefined) return '缺失'
  if (value === null) return 'null'
  if (Array.isArray(value)) return '数组'
  if (typeof value === 'object') return '对象'
  if (typeof value === 'string') return value === '' ? '字符串 ""' : '字符串'
  if (typeof value === 'boolean') return '布尔值'
  if (typeof value === 'number') return '数字'
  return typeof value
}

export function objectField(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(path + ' 应为对象，实际为' + valueType(value) + '。请按字段名提交 JSON 对象。')
  }
  return value as Record<string, unknown>
}

export function arrayField(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) {
    const hint = path === 'assets.道具资产' || path.endsWith('.props')
      ? '有道具时填写列表，无道具时填写 []。' : '请用 JSON 数组提交该字段。'
    throw new Error(path + ' 应为数组，实际为' + valueType(value) + '。' + hint)
  }
  return value
}
