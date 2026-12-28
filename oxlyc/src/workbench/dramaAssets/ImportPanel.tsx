import { useTranslation } from 'react-i18next'
import { flowLabel } from './assetFlowLabels'
import { useRef, useState } from 'react'
import { importDramaMasterTable, type DramaLibrary } from './model'
import { PromptFileDelivery } from './PromptFileDelivery'
import { ImportSummary } from './ImportSummary'
import { ScriptEvidenceReview } from './ScriptEvidenceReview'
import { SceneSupplementPanel } from './SceneSupplementPanel'
import { addSceneSupplements } from '../../../electron/shared/drama/sceneSupplements'
import type { DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'

type Preview = { name: string; library: DramaLibrary; base?: DramaLibrary; raw: Record<string, unknown> }

export function ImportPanel({ projectId, previous, imagePromptLanguage, apply, attach, close }: {
  projectId: string
  previous?: DramaLibrary
  imagePromptLanguage?: DramaPromptLanguage
  apply: (next: DramaLibrary, raw: Record<string, unknown>, options: { script?: string; language?: DramaPromptLanguage }) => Promise<void>
  attach: (name: string, html: string) => Promise<void>
  close: () => void
}) {
  useTranslation()
  const [preview, setPreview] = useState<Preview>()
  const [language, setLanguage] = useState<DramaPromptLanguage>()
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const busy = useRef(false)
  const [supplementing, setSupplementing] = useState(false)
  const stale = !!preview && preview.base !== previous

  async function perform(fn: () => Promise<void>) {
    if (busy.current) return
    busy.current = true
    setWorking(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      busy.current = false
      setWorking(false)
    }
  }
  function prepare(name: string, raw: Record<string, unknown>) {
    setPreview({ name, raw, base: previous, library: importDramaMasterTable(raw, previous) })
  }
  async function readFile(file: File) {
    if (/\.html?$/i.test(file.name)) {
      await attach(file.name, await file.text())
      close()
    } else if (/\.json$/i.test(file.name)) {
      prepare(file.name, JSON.parse((await file.text()).replace(/^\uFEFF/, '')))
    } else throw Error(flowLabel('请选择 JSON 工作稿或 HTML 参考网页。'))
  }
  if (supplementing && preview) return <SceneSupplementPanel projectId={projectId} library={preview.library}
    raw={preview.raw} close={() => setSupplementing(false)} apply={async (id, items) => {
      const library = addSceneSupplements(preview.library, id, items)
      setPreview({ ...preview, library, raw: { ...preview.raw, dopi_asset_supplements: library.supplements } })
    }} />
  return (
    <section className="drama-sheet drama-review-form" aria-label={flowLabel('导入已有工作稿')}>
      <header><h2>{flowLabel('导入已有工作稿')}</h2><button disabled={working} onClick={close}>{flowLabel('关闭')}</button></header>
      {!preview ? <label className="drama-file">
        {flowLabel('选择 JSON 工作稿或 HTML 参考网页')}
        <input type="file" accept=".json,.html,.htm" disabled={working} onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void perform(() => readFile(file))
        }} />
      </label> : <>
        <PromptFileDelivery projectId={projectId} library={preview.library} />
        <button disabled={working} onClick={() => setSupplementing(true)}>{flowLabel('补漏')}</button>
        <ImportSummary previous={preview.base} preview={preview.library} todos={preview.library.todos || []}
          language={language ?? imagePromptLanguage} onLanguageChange={setLanguage}
          setPreview={library => setPreview({ ...preview, library })} />
        <ScriptEvidenceReview library={preview.library} sourceChecked={false} />
        {stale && <p role="status">{flowLabel('资产库已更新，请根据最新内容重新核对。')}{' '}
          <button onClick={() => void perform(async () => prepare(preview.name, preview.raw))}>{flowLabel('刷新入库预览')}</button>
        </p>}
        <button className="primary" disabled={working || stale} onClick={() => void perform(async () => {
          await apply(preview.library, preview.raw, { language })
          close()
        })}>{flowLabel('铺入资产库')}</button>
        <button disabled={working} onClick={() => setPreview(undefined)}>{flowLabel('重选来源')}</button>
      </>}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
