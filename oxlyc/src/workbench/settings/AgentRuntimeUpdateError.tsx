import React from 'react'
import { useTranslation } from 'react-i18next'
import { sanitizePortableRuntimeDiagnosticText } from '../../../electron/ai/hermes/portable/diagnostics'
import { PortableRuntimeError } from './PortableRuntimeError'

const buildPrefix = /^Hermes\s*(?:界面构建失败|(?:Desktop|interface|UI) build failed)\s*[:：]?\s*/i
const modelPickerFailure = /Pinned Hermes custom model picker changed/i
const maxSummaryLength = 200

// Older runtime bridges place the raw Vite output before the exception.
// Keep a readable cause in the status row and preserve the report for support.
function buildReason(message: string): string {
  const lines = message.replace(buildPrefix, '').split(/[\r\n]+/).map(line => line.trim()).filter(line =>
    line && !/(?:^at\s|^file:\/\/|^throw |gzip:|\d[\d,.]*\s+[kMG]?B\s*$|^Node\.js v|^\^+$)/i.test(line))
  return lines.find(line => /(?:\b\w*Error:\s*\S|\bERR_[A-Z_]+|\bE(?:NOENT|ACCES|PERM|NOSPC)\b|could not resolve|is not exported by)/i.test(line))
    ?? lines[0] ?? ''
}

export function AgentRuntimeUpdateError({ message, details }: { message: string; details?: string }): React.ReactElement {
  const { t } = useTranslation()
  const text = sanitizePortableRuntimeDiagnosticText(message).trim()
  const log = details ? sanitizePortableRuntimeDiagnosticText(details).trim() : ''
  const picker = modelPickerFailure.test(text) || modelPickerFailure.test(log)
  const build = buildPrefix.test(text) || picker
  const reason = picker ? t('settings.ai.runtime.update.modelPickerChanged')
    : build ? buildReason(text) : (text.split(/[\r\n]/, 1)[0] || t('settings.ai.runtime.update.failed'))
  const summary = reason.length > maxSummaryLength ? reason.slice(0, maxSummaryLength - 1) + '…' : reason
  const collapsed = build || summary !== text || log.length > maxSummaryLength || /[\r\n]/.test(log)
  const report = collapsed && !log.includes(text) ? [text, log].filter(Boolean).join('\n\n') : log
  return <div className="min-w-0 flex-1 text-micro">
    <div role="alert" className="select-text break-words leading-relaxed text-workbench-danger">
      {build && <strong className="block font-medium">{t('settings.ai.runtime.update.buildFailed')}</strong>}
      {summary}
    </div>
    <PortableRuntimeError details={report} collapsed={collapsed} />
  </div>
}
