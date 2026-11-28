export function modelDownloadProgress(row: Record<string, unknown>) {
  const status = (row.download_status || {}) as Record<string, unknown>
  const current = Number(status.current || 0)
  const total = Number(status.total || row.size || 0)
  const raw = total > 0 && current > 0 ? (current / total) * 100 : Number(status.percent || 0)
  const percent = Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : 0
  const error = String(status.error || (status.cancelled ? '下载已停止' : ''))
  const active = !error && Object.keys(status).length > 0
  return { percent, error, active, current, total }
}
