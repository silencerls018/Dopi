import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { cthinkText } from './cthinkText'
import type { SimpaiBridge, SimpaiModelStatusPayload } from '../../../../desktop/simpaiBridgeTypes'

import { modelDownloadProgress } from './modelDownloadProgress'

const sizeLabel = (bytes: number) =>
  bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`

export function CThinkModelDownloads({
  bridge,
  payload,
  onReady,
}: {
  bridge?: SimpaiBridge
  payload: SimpaiModelStatusPayload
  onReady: () => void
}) {
  useTranslation()
  const [status, setStatus] = React.useState<Record<string, unknown> | null>(null)
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [notice, setNotice] = React.useState('')
  const [refresh, setRefresh] = React.useState(0)
  const readyCallback = React.useRef(onReady)
  readyCallback.current = onReady
  const signature = JSON.stringify(payload)
  const latest = React.useRef(signature)
  latest.current = signature

  React.useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    let sawMissing = false
    setStatus(null)
    setError('')
    setNotice('')
    const probe = async () => {
      if (!bridge) return
      try {
        const result = await bridge.modelStatus(JSON.parse(signature))
        if (disposed) return
        setStatus(result)
        setError('')
        if (result.ready === true) {
          if (sawMissing || refresh > 0) {
            setNotice('模型已就绪')
            readyCallback.current()
          }
          return
        }
        sawMissing = true
      } catch (reason) {
        if (disposed) return
        setError(reason instanceof Error ? reason.message : String(reason))
      }
      if (!disposed) timer = setTimeout(() => void probe(), 2500)
    }
    void probe()
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [bridge, signature, refresh])

  const download = async (row?: Record<string, unknown>) => {
    if (!bridge?.modelDownloads) {
      setError('请重新构建并重启桌面应用，以启用模型下载。')
      return
    }
    setBusy(true)
    setError('')
    try {
      const response = await bridge.modelDownloads({ ...payload, ...(row ? { missing_model: row } : {}) })
      if (latest.current !== signature) return
      setNotice(
        Number(response.queued_count) > 0
          ? `已加入 ${response.queued_count} 个下载任务，正在等待进度…`
          : '未创建下载任务，请检查文件状态后重试。',
      )
      setRefresh((value) => value + 1)
    } catch (reason) {
      if (latest.current === signature) setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }
  const rows = Array.isArray(status?.missing_models) ? (status.missing_models as Record<string, unknown>[]) : []
  return (
    <details open className="min-w-0 rounded-lg border border-white/10 p-3">
      <summary className="cursor-pointer text-sm text-white/75">
        {uiText('modelFiles')}{status?.ready ? uiText('ready') : status ? uiText('missing', { value1: rows.length }) : uiText('checking')}
      </summary>
      <div className="mt-3 grid gap-3">
        <p className="text-xs leading-5 text-white/50">{uiText('checkFilesRequiredByTheCurrentPresetAnd')}</p>
        {status?.ready === true ? (
          <p role="status" className="text-xs leading-5 text-oxlyc-media-success">
            {uiText('noMissingFilesDetectedForThisSelectionYou')}</p>
        ) : null}
        {notice ? (
          <p role="status" className="text-xs text-oxlyc-media-success">
            {notice}
          </p>
        ) : null}
        {rows.length > 0 ? (
          <button
            type="button"
            className="rounded border border-oxlyc-media-success/30 px-3 py-2 text-xs text-oxlyc-media-success disabled:opacity-40"
            disabled={busy || status?.can_download !== true || rows.every((row) => modelDownloadProgress(row).active)}
            onClick={() => void download()}
          >
            {uiText('downloadAllMissingModels')}</button>
        ) : null}
        {rows.map((row) => {
          const progress = modelDownloadProgress(row)
          const name = String(row.path_file || row.name || '')
          return (
            <div
              key={String(row.status_key || `${row.cata}/${name}`)}
              className="grid gap-2 rounded border border-white/10 p-2 text-xs"
            >
              <div className="break-all text-white/75">{cthinkText(name)}</div>
              <div className="flex items-center justify-between gap-2 text-white/45">
                <span>
                  {progress.total > 0
                    ? `${sizeLabel(progress.current)} / ${sizeLabel(progress.total)}`
                    : String(row.human_size || '大小待确认')}
                </span>
                <span>{progress.percent.toFixed(1)}%</span>
              </div>
              <progress
                aria-label={uiText('downloadProgress', { value1: name })}
                className="h-1.5 w-full accent-emerald-300"
                max={100}
                value={progress.percent}
              />
              {progress.error ? <p className="break-words text-oxlyc-media-danger">{cthinkText(progress.error)}</p> : null}
              <button
                type="button"
                className="justify-self-end rounded border border-white/15 px-2 py-1 disabled:opacity-40"
                disabled={busy || status?.can_download !== true || progress.active}
                onClick={() => void download(row)}
              >
                {progress.error
                  ? uiText('retryDownload')
                  : progress.active
                    ? progress.percent >= 100
                      ? uiText('verifying')
                      : uiText('downloading')
                    : uiText('download2')}
              </button>
            </div>
          )
        })}
        {rows.length > 0 && status?.can_download !== true ? (
          <p className="text-xs text-oxlyc-media-warning">
            {uiText('noDownloadSourceIsAvailableForTheSelected')}</p>
        ) : null}
        {error ? (
          <p role="alert" className="break-words text-xs text-oxlyc-media-danger">
            {cthinkText(error)}
          </p>
        ) : null}
      </div>
    </details>
  )
}
