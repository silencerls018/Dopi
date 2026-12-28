import { useTranslation } from 'react-i18next'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { cn } from '../../../utils/cn'
import { cthinkText } from './cthink/cthinkText'

/**
 * Phase E Task E11 — Provenance viewer.
 *
 * Displays full generation provenance for a node's current result so the
 * user can: see why this looks the way it does, copy the exact prompt, or
 * "regenerate with the same params" (button delegated to caller via
 * onRegenerate). Falls back to a friendly "no provenance recorded" message
 * for legacy v0.4.0 nodes that predate E11.
 */

type Props = {
  node: GenerationCanvasNode
  open: boolean
  onClose: () => void
  /** Optional regenerate handler — if absent, button is hidden. */
}

function copyToClipboard(text: string): void {
  if (!text) return
  try {
    void navigator.clipboard?.writeText(text)
  } catch {
    /* ignore */
  }
}

export default function ProvenancePanel({ node, open, onClose }: Props): React.JSX.Element | null {
  const { t, i18n } = useTranslation()
  if (!open) return null
  const provenance = node.result?.provenance
  const requestedModel = provenance?.params?.requestedModelName
  return (
    <div
      className="fixed inset-0 z-[210] grid place-items-center bg-black/30 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('generationCommon.provenance.dialogAria')}
      onClick={onClose}
    >
      <div
        className={cn(
          'w-full max-w-[560px] max-h-[80vh] overflow-y-auto',
          'bg-oxlyc-paper border border-oxlyc-line rounded-oxlyc-lg shadow-oxlyc-md p-5',
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-title font-medium text-oxlyc-ink m-0">
            {t('generationCommon.provenance.title', { name: node.title || node.kind })}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-oxlyc-ink-40 hover:text-oxlyc-ink text-h2 leading-none"
            aria-label={t('common.close')}
          >
            ×
          </button>
        </div>

        {!provenance ? (
          <div className="text-body-sm text-oxlyc-ink-40 leading-relaxed">
            {t('generationCommon.provenance.unavailable')}
            <div className="mt-2 text-caption">
              {t('generationCommon.provenance.possibleReasons')}
              <ul className="list-disc list-inside mt-1 space-y-0.5">
                <li>{t('generationCommon.provenance.legacyReason')}</li>
                <li>{t('generationCommon.provenance.localReason')}</li>
                <li>{t('generationCommon.provenance.failedReason')}</li>
              </ul>
            </div>
          </div>
        ) : (
          <div className="space-y-3 text-caption">
            <ProvenanceRow label={t('generationCommon.provenance.provider')} value={cthinkText(provenance.provider || '—')} />
            {typeof requestedModel === 'string' && requestedModel ? (
              <>
                <ProvenanceRow label={t('generationCommon.provenance.requestedModel')} value={requestedModel} />
                <ProvenanceRow label={t('generationCommon.provenance.reportedModel')}
                  value={provenance.modelVersion || t('generationCommon.provenance.modelNotReported')} />
              </>
            ) : <ProvenanceRow label={t('generationCommon.provenance.model')} value={provenance.modelKey || '—'} />}
            <ProvenanceRow
              label={t('generationCommon.provenance.time')}
              value={new Date(provenance.timestamp).toLocaleString(i18n.resolvedLanguage || i18n.language)}
            />
            {typeof provenance.seed === 'number' ? (
              <ProvenanceRow label={t('generationCommon.provenance.seed')} value={String(provenance.seed)} mono />
            ) : null}
            <div>
              <div className="text-micro text-oxlyc-ink-40 uppercase tracking-wide mb-1">
                {t('generationCommon.provenance.prompt')}
              </div>
              <div className="bg-oxlyc-bg border border-oxlyc-line-soft rounded-oxlyc-sm p-2 text-caption font-mono leading-relaxed whitespace-pre-wrap break-words text-oxlyc-ink-80">
                {provenance.prompt || t('generationCommon.provenance.empty')}
              </div>
              {provenance.prompt ? (
                <button
                  type="button"
                  onClick={() => copyToClipboard(provenance.prompt || '')}
                  className="mt-1 text-micro text-oxlyc-accent hover:underline"
                >
                  {t('generationCommon.provenance.copyPrompt')}
                </button>
              ) : null}
            </div>
            {provenance.negativePrompt ? (
              <div>
                <div className="text-micro text-oxlyc-ink-40 uppercase tracking-wide mb-1">
                  {t('generationCommon.provenance.negativePrompt')}
                </div>
                <div className="bg-oxlyc-bg border border-oxlyc-line-soft rounded-oxlyc-sm p-2 text-caption font-mono">
                  {provenance.negativePrompt}
                </div>
              </div>
            ) : null}
            {provenance.params && Object.keys(provenance.params).length > 0 ? (
              <div>
                <div className="text-micro text-oxlyc-ink-40 uppercase tracking-wide mb-1">
                  {t('generationCommon.provenance.params')}
                </div>
                <pre className="bg-oxlyc-bg border border-oxlyc-line-soft rounded-oxlyc-sm p-2 text-micro font-mono overflow-x-auto text-oxlyc-ink-80">
                  {JSON.stringify(provenance.params, null, 2)}
                </pre>
              </div>
            ) : null}
            {provenance.vendorRequestId ? (
              <ProvenanceRow
                label={t('generationCommon.provenance.requestId')}
                value={provenance.vendorRequestId}
                mono
                small
              />
            ) : null}
          </div>
        )}
      </div>
    </div>
  )
}

function ProvenanceRow({
  label,
  value,
  mono,
  small,
}: {
  label: string
  value: string
  mono?: boolean
  small?: boolean
}): React.JSX.Element {
  return (
    <div className="flex items-baseline gap-3">
      <div className={cn('text-oxlyc-ink-40 shrink-0 w-[80px] text-micro')}>{label}</div>
      <div
        className={cn(
          'flex-1 text-oxlyc-ink-80',
          mono ? 'font-mono' : '',
          small ? 'text-micro' : 'text-caption',
          'break-words',
        )}
      >
        {value}
      </div>
    </div>
  )
}
