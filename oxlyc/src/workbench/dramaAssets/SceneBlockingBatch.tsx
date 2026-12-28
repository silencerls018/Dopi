import { useTranslation } from 'react-i18next'
import i18n from '../../i18n'
import { blockingIssue } from './blockingIssue'
import { useEffect, useRef, useState } from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { mintSpendGrant } from '../api/taskApi'
import { blockingBatchRow, type BlockingBatchRow, type BlockingBatchSlot } from '../../../electron/shared/blockingBatch'
import { blockingGenerationNodeId, type BlockingGenerationJob } from '../../../electron/shared/blockingGeneration'
import { useBlockingImageModel } from './BlockingImageModelPicker'
import { BatchCheckbox, BlockingBatchSceneRow } from './BlockingBatchSceneRow'

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const active = (job?: BlockingGenerationJob) => job && ['queued', 'preparing', 'running'].includes(job.status)

export default function SceneBlockingBatch({
  projectId,
  onWritePrompts,
}: {
  projectId: string
  onWritePrompts?: () => void
}) {
  const { t } = useTranslation()
  const desktop = getDesktopBridge()
  const batch = desktop?.blockingBatch
  const generation = desktop?.blockingGeneration
  const [rows, setRows] = useState<BlockingBatchRow[]>([])
  const [jobs, setJobs] = useState<Record<string, BlockingGenerationJob>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(true)
  const [reload, setReload] = useState(0)
  const [starting, setStarting] = useState(false)
  const submitting = useRef(false)
  const [selection, setSelection] = useState<Map<string, BlockingBatchSlot[]>>(() => new Map())
  const eligible = rows.filter(
    (row) =>
      row.missing.length && !row.error && !active(jobs[row.sceneId]) && jobs[row.sceneId]?.status !== 'recoverable',
  )
  const availableCount = eligible.reduce((n, row) => n + row.missing.length, 0)
  const scenes = eligible.flatMap(({ sceneId, revision, missing }) => {
    const chosen = selection.get(sceneId) ?? []
    const slots = missing.filter(slot => chosen.includes(slot) && (slot === 'A' || !missing.includes('A') || chosen.includes('A')))
    return slots.length ? [{ sceneId, revision, slots }] : []
  })
  const count = scenes.reduce((n, scene) => n + scene.slots.length, 0)
  const { model, modelInputs, picker } = useBlockingImageModel([...new Set(scenes.flatMap(scene => scene.slots))])
  useEffect(() => {
    let alive = true
    const api = desktop?.sceneBlocking
    if (!batch || !generation || !api) {
      setNotice(i18n.t('runtime.sceneBlocking.desktopRequired'))
      setLoading(false)
      return
    }
    setLoading(true)
    setNotice('')
    setErrors({})
    // Subscribe first. Jobs can finish while another scene in the project is being prepared.
    const changes = new Map<string, BlockingGenerationJob>()
    const off = generation.onChanged((job) => {
      if (!alive || job.projectId !== projectId) return
      changes.set(job.sceneId, job)
      setJobs((previous) => ({ ...previous, [job.sceneId]: job }))
    })
    const offScene = api.onChanged((change) => {
      if (change.projectId !== projectId) return
      void api
        .inspect({ projectId, sceneId: change.sceneId })
        .then((state) => {
          if (!alive || !state.record) return
          const update = blockingBatchRow(change.sceneId, state)
          setRows((previous) =>
            previous.map((row) =>
              row.sceneId === update.sceneId && update.revision >= row.revision ? { ...update, name: row.name } : row,
            ),
          )
        })
        .catch((error) => {
          if (alive) setNotice(message(error))
        })
    })
    void (async () => {
      const planned = await batch.preview({ projectId })
      const existing = await generation.list({ projectId })
      const snapshots = await api.list({ projectId })
      if (!alive) return
      const latest = new Map(snapshots.map((snapshot) => [snapshot.sceneId, snapshot]))
      setRows(
        planned.map((row) => {
          const state = latest.get(row.sceneId)
          if (!state?.record || row.error || state.record.revision < row.revision) return row
          return { ...blockingBatchRow(row.sceneId, state), name: row.name }
        }),
      )
      setJobs(Object.fromEntries([...existing, ...changes.values()].map((job) => [job.sceneId, job])))
    })()
      .catch((error) => {
        if (alive) { setRows([]); setNotice(message(error)) }
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
      off()
      offScene()
    }
  }, [desktop, batch, generation, projectId, reload])
  async function start() {
    if (loading || !batch || !model?.vendor || !modelInputs || !count || submitting.current) return
    submitting.current = true
    setStarting(true)
    setNotice('')
    setErrors({})
    try {
      const grantId = await mintSpendGrant(
        scenes.flatMap((scene) => scene.slots.map((slot) => blockingGenerationNodeId(scene.sceneId, slot))),
        1,
      )
      const receipts = await batch.start({
        projectId,
        vendor: model.vendor,
        modelKey: model.value,
        grantId,
        scenes,
        modelInputs,
      })
      setErrors(Object.fromEntries(receipts.filter((r) => r.error).map((r) => [r.sceneId, r.error!])))
      setSelection(previous => {
        const next = new Map(previous)
        for (const receipt of receipts) if (!receipt.error) next.delete(receipt.sceneId)
        return next
      })
    } catch (error) {
      setNotice(message(error))
    } finally {
      submitting.current = false
      setStarting(false)
    }
  }
  const total = rows.reduce((n, row) => n + row.total, 0)
  const ready = total - rows.reduce((n, row) => n + row.missing.length, 0)
  const needsReview = rows.filter((row) => row.error).length
  return (
    <div className="blocking-batch-content">
      <div className="blocking-batch-scroll">
      <p role="status">
        {loading
          ? t('runtime.sceneBlocking.preparingScenes')
          : rows.length
            ? t('runtime.sceneBlocking.sceneCount', { count: rows.length }) +
              (total ? t('runtime.sceneBlocking.progress', { ready, total }) : '') +
              (needsReview ? ' · ' + t('runtime.sceneBlocking.reviewCount', { count: needsReview }) : '')
            : notice
              ? ''
              : t('runtime.sceneBlocking.emptyScenes')}
      </p>
      {rows.length > 0 && (
        <>
        {availableCount > 0 && <div className="blocking-batch-selection">
          <label>
            <BatchCheckbox label={t('runtime.sceneBlocking.selectMissing')} count={count} total={availableCount} disabled={loading || starting}
              onChange={checked => setSelection(checked ? new Map(eligible.map(row => [row.sceneId, row.missing])) : new Map())} />
            {t('runtime.sceneBlocking.selectMissing')}
          </label>
          {eligible.some(row => row.missing.length === 2) && <small>{t('runtime.sceneBlocking.pairHelp')}</small>}
        </div>}
        <ul aria-label={t('runtime.sceneBlocking.sceneProgress')}>
          {rows.map((row) => {
            const job = jobs[row.sceneId]
            const error =
              row.error ||
              errors[row.sceneId] ||
              (row.missing.length && job && ['failed', 'recoverable'].includes(job.status) ? job.error : '')
            return <BlockingBatchSceneRow key={row.sceneId} row={row} job={job} error={error || undefined}
              selected={scenes.find(scene => scene.sceneId === row.sceneId)?.slots ?? []}
              available={eligible.includes(row)} disabled={loading || starting}
              onSelect={slots => setSelection(previous => new Map(previous).set(row.sceneId, slots))}
              onRecover={() => void generation?.recover({ projectId, sceneId: row.sceneId }).catch(error => setNotice(message(error)))} />
          })}
        </ul>
        </>
      )}
      {onWritePrompts && (
        <details>
          <summary>{t('runtime.sceneBlocking.promptTools')}</summary>
          <button type="button" onClick={onWritePrompts}>
            {t('runtime.sceneBlocking.writeWithSkill')}
          </button>
        </details>
      )}
      </div>
      <footer>
        {notice && <p role="alert">{blockingIssue(notice)}</p>}
        {availableCount > 0 && picker}
        <div>
          <button type="button" disabled={loading || starting} onClick={() => setReload((n) => n + 1)}>
            {t('runtime.sceneBlocking.refresh')}
          </button>
          {availableCount > 0 && (
            <button
              className="blocking-batch-generate"
              type="button"
              disabled={loading || !count || !model || !modelInputs || starting}
              onClick={() => void start()}
            >
              {starting ? t('runtime.sceneBlocking.submitting') : count ? t('runtime.sceneBlocking.generateSelected', { count }) : t('runtime.sceneBlocking.selectDiagrams')}
            </button>
          )}
        </div>
      </footer>
    </div>
  )
}
