import { useState } from 'react'
import type { ShotModelPickerSpec } from '../../../../electron/shared/shotModelPicker'
import { listShotModelOptions, shotModelId, shotQuestionCatalog, useShotModelCatalog, type ImageModel } from './shotModelCatalog'

export function ShotBlockingQuestion({spec, before, after, disabled, onChoose, onLater}: {
  spec: ShotModelPickerSpec; before: string[]; after: string[]; disabled: boolean
  onChoose: (model: ImageModel) => void
  onLater?: () => void
}) {
  const {catalog, error, refresh} = useShotModelCatalog(listShotModelOptions)
  const [search, setSearch] = useState('')
  const [vendor, setVendor] = useState('')
  const [selection, setSelection] = useState('')
  const phase = spec.phase === 'initial' ? '首图' : '垫图改图'
  const available = shotQuestionCatalog(catalog || [], spec, before, after)
  const vendors = new Map(available.map(model => [model.vendor, model.vendorName || model.vendor]))
  const source = vendors.has(vendor) ? vendor : ''
  const terms = search.toLocaleLowerCase().trim().split(/\s+/u)
  const visible = available.filter(model => (!source || model.vendor === source) &&
    terms.every(term => [model.label, model.vendor, model.modelKey].join(' ').toLocaleLowerCase().includes(term)))
  const chosen = visible.find(model => shotModelId(model) === selection)
  return <section className="canvas-chat__question canvas-chat__shot-question" aria-label={'选择站位图' + phase + '模型'}>
    <p>这次站位图的{phase}用哪个模型？</p>
    {error ? <p role="status">暂时无法读取生图模型。<button type="button" onClick={refresh}>重试</button></p>
      : !catalog ? <p role="status">正在读取生图模型…</p>
      : !available.length ? <p role="status">当前没有可用于{phase}的已连接模型符合来源要求。</p>
      : <>
        <label>搜索站位图模型<input type="search" value={search} placeholder="模型名称、标识或来源"
          onChange={event => setSearch(event.target.value)} /></label>
        <label>筛选模型来源<select value={source} onChange={event => setVendor(event.target.value)}>
          <option value="">全部来源</option>
          {[...vendors].map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label>{phase}模型<select value={chosen ? selection : ''} onChange={event => setSelection(event.target.value)}>
          <option value="">{visible.length ? '选择模型（' + visible.length + ' 项）' : '没有匹配的模型'}</option>
          {visible.map(model => <option key={shotModelId(model)} value={shotModelId(model)}>{model.label}</option>)}
        </select></label>
      </>}
    <div className="canvas-chat__question-options">
      {!!available.length && <button type="button" disabled={disabled || !chosen} onClick={() => chosen && onChoose(chosen)}>使用所选模型并继续</button>}
      {onLater && <button type="button" disabled={disabled} onClick={onLater}>稍后选择</button>}
    </div>
  </section>
}
