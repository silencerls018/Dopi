import { useEffect, useId, useRef, useState, type MouseEvent } from 'react'
import { IconArrowLeft, IconArrowRight, IconCheck, IconInfoCircle, IconLock } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import type { PackageMode, PackagePreview, PackageScope, PackageSummary } from '../../../electron/shared/projectPackage'
import { DesignModal, OxlycBrand, WorkbenchButton } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { toast } from '../../ui/toast'
import { ArchiveArt, ArchiveArtDefs } from './ArchiveArt'
import type { LocalProjectSummary } from './localProjectStore'
import './projectArchiveDialog.css'

type Props = {
  project: LocalProjectSummary
  beforeExport: (projectId: string) => Promise<void>
  onClose: () => void
}
const steps = ['library.archiveScope', 'library.archiveUse', 'library.archiveReview'] as const
const questions = ['library.archiveScopeQuestion', 'library.archiveUseQuestion', 'library.archiveConfirm'] as const
const labels = {
  canvas: ['library.archiveCanvas', 'library.archiveCanvasHint'],
  project: ['library.archiveAll', 'library.archiveAllHint'],
  media: ['library.archiveMedia', 'library.archiveMediaHint'],
  edit: ['library.archiveEdit', 'library.archiveEditHint'],
} as const

function size(bytes: number) {
  let unit = 0
  while (bytes >= 1024 && unit < 4) { bytes /= 1024; unit++ }
  return bytes.toFixed(unit ? 2 : 0) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][unit]
}

function ArchiveReview({ summary, mode, scope, preview, prefix }: {
  summary: PackageSummary; mode: PackageMode; scope: PackageScope; preview: PackagePreview; prefix: string
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const more = summary.count - preview.canvas.count
  return <>
    <div className="archive-review">
      <ArchiveArt type="zip" prefix={prefix} />
      <dl>
        <div><dt>{t(steps[0])}</dt><dd>{t(labels[scope][0])}{scope === 'canvas' && ' · ' + preview.canvasName}</dd></div>
        <div><dt>{t(steps[1])}</dt><dd>{t(mode === 'edit' ? 'library.archiveEditReview' : 'library.archiveMedia')}</dd></div>
        <div><dt>{t('library.archiveOriginals')}</dt><dd>{t('library.archiveCount', { total: summary.count })} · {size(summary.bytes)}</dd></div>
      </dl>
    </div>
    {more > 0 && <div className="archive-note"><IconInfoCircle size={16} aria-hidden />
      {t('library.archiveMore', { total: more })}</div>}
    {summary.unavailable > 0 && <div role="alert" className="archive-note"><IconInfoCircle size={16} aria-hidden />
      {t('library.archiveUnavailable', { total: summary.unavailable })}</div>}
    <div className="archive-privacy"><IconLock size={15} aria-hidden />{t('library.archivePrivacy')}</div>
    <details className="archive-list" onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>{t('library.archiveView')}</summary>
      {expanded && <div>
        {mode === 'edit' && <div>{t('library.archiveProjectData')}</div>}
        <pre>{summary.files.join('\n')}</pre>
      </div>}
    </details>
  </>
}

export function ProjectArchiveDialog({ project, beforeExport, onClose }: Props) {
  const { t } = useTranslation()
  const prefix = 'archive-' + useId().replace(/:/g, '')
  const [step, setStep] = useState(0)
  const [scope, setScope] = useState<PackageScope>()
  const [mode, setMode] = useState<PackageMode>()
  const [preview, setPreview] = useState<PackagePreview>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const prepare = useRef(beforeExport)
  const heading = useRef<HTMLHeadingElement>(null)
  const lastClick = useRef<{ x: number; y: number; time: number }>(undefined)
  const summary = scope && preview?.[scope]

  useEffect(() => {
    let closed = false
    const scan = async () => {
      const load = getDesktopBridge()?.workspace?.previewArchive
      if (!load) throw new Error(t('library.archiveSaveFailed'))
      await prepare.current(project.id)
      if (closed) return
      const result = await load(project.id)
      if (!closed) setPreview(result)
    }
    void Promise.resolve().then(() => closed ? undefined : scan()).catch(reason => {
      if (!closed) setError(reason instanceof Error ? reason.message : t('library.archiveSaveFailed'))
    })
    return () => { closed = true }
  }, [attempt, project.id, t])

  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [step, preview])

  function repeat(event: MouseEvent) {
    if (!event.detail) return false
    const last = lastClick.current
    const point = { x: event.clientX, y: event.clientY, time: performance.now() }
    if (last && point.time - last.time < 300 && Math.hypot(point.x - last.x, point.y - last.y) < 8) return true
    lastClick.current = point
    return false
  }

  async function save(event: MouseEvent) {
    if (!scope || !mode || !summary || saving || repeat(event)) return
    setSaving(true)
    try {
      const exportArchive = getDesktopBridge()?.workspace?.exportArchive
      if (!exportArchive) throw new Error(t('library.archiveSaveFailed'))
      const path = await exportArchive(project.id, { scope, mode, stamp: summary.stamp })
      if (path) {
        onClose()
        toast(t(mode === 'media' ? 'library.archiveMediaSaved' : 'library.archiveSaved', { path }), 'success')
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('library.archiveSaveFailed'))
    } finally {
      setSaving(false)
    }
  }

  function option(type: PackageScope | PackageMode) {
    const data = type === 'canvas' || type === 'project' ? preview?.[type] : undefined
    const empty = type === 'media' && !summary?.count
    const bigger = type === 'project' && preview && preview.project.bytes > preview.canvas.bytes
    const arrow = <span className="archive-arrow"><IconArrowRight size={17} aria-hidden /></span>
    return <button type="button" data-archive-option={type} key={type} disabled={empty}
      aria-current={(type === scope || type === mode) || undefined}
      className="archive-option" onClick={event => {
        if (repeat(event)) return
        if (type === 'project' || type === 'canvas') {
          if (scope !== type) setMode(undefined)
          setScope(type)
          setStep(1)
        } else {
          setMode(type)
          setStep(2)
        }
      }}>
      <ArchiveArt type={type} prefix={prefix} />
      <span className="archive-copy">
        <span className="archive-name">{t(labels[type][0])}
          {type === 'canvas' && preview && <span className="archive-scene" title={preview.canvasName}>{preview.canvasName}</span>}
          {bigger && <span className="archive-badge">{t('library.archiveBigger')}</span>}
          {!data && arrow}
        </span>
        <span className="archive-description">{t(empty ? 'library.archiveEmpty' : labels[type][1])}</span>
      </span>
      {data && <span className="archive-measure">
        <strong>{t('library.archiveCount', { total: data.count })}</strong> · {size(data.bytes)}{arrow}
      </span>}
    </button>
  }

  return <DesignModal opened centered size={760} zIndex={10000} radius={20} className="project-archive"
    title={<span className="archive-brand"><OxlycBrand /> <span>{t('library.archiveProject')} · {project.name}</span></span>}
    closeButtonProps={{ 'aria-label': t('common.close') }} withCloseButton={!saving}
    closeOnClickOutside={!saving} closeOnEscape={!saving} onClose={() => { if (!saving) onClose() }}>
    {error ? <div className="archive-error">
      <div role="alert">{error}</div>
      <WorkbenchButton className="oxlyc-feedback__button" onClick={() => {
        setPreview(undefined); setScope(undefined); setMode(undefined); setStep(0); setError(''); setAttempt(attempt + 1)
      }}>{t('library.archiveRetry')}</WorkbenchButton>
    </div> : !preview ? <div role="status" className="archive-loading">{t('library.archiveScan')}</div> : <>
      <ArchiveArtDefs prefix={prefix} />
      <div className="archive-heading">
        <h2 ref={heading} tabIndex={-1} data-autofocus>{t(questions[step])}</h2>
        <ol>{steps.map((label, index) =>
          <li key={label} aria-current={step === index ? 'step' : undefined} data-done={step > index}>
            <span>{step > index ? <IconCheck size={14} aria-hidden /> : index + 1}</span>{t(label)}
          </li>)}</ol>
      </div>
      <section className="archive-stage" key={step}>
        {step === 0 && <div className="archive-options">{option('canvas')}{option('project')}</div>}
        {step === 1 && <div className="archive-options">{option('media')}{option('edit')}</div>}
        {step === 2 && scope && mode && summary &&
          <ArchiveReview {...{ summary, mode, scope, preview, prefix }} />}
      </section>
      {step > 0 && scope && summary && <div className="archive-actions">
        <WorkbenchButton className="oxlyc-feedback__button" onClick={() => setStep(step - 1)} disabled={saving}>
          <IconArrowLeft size={16} aria-hidden />{t('library.archiveBack')}
        </WorkbenchButton>
        {step === 1 ? <span>{t(labels[scope][0])} · {scope === 'canvas' ? preview.canvasName : t('library.archiveCount', { total: summary.count })}</span>
          : <WorkbenchButton className="oxlyc-feedback__button archive-confirm" loading={saving} onClick={save}>
            {t(saving ? 'library.archivingProject' : summary.unavailable ? 'library.archivePartial' : 'library.archiveConfirm')}
          </WorkbenchButton>}
      </div>}
    </>}
  </DesignModal>
}
