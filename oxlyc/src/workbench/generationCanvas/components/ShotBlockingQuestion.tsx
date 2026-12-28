import { chatText } from '../../../../electron/shared/canvasChatCopy'
import type { ShotModelPickerSpec } from '../../../../electron/shared/shotModelPicker'
import { shotModelId, shotQuestionCatalog, type useShotBlockingControls, type ImageModel } from './shotModelCatalog'

export function ShotBlockingQuestion({spec, before, after, disabled, onChoose, onLater, controls}: {
  spec: ShotModelPickerSpec; before: string[]; after: string[]; disabled: boolean
  onChoose: (model: ImageModel) => void
  onLater?: () => void
  controls: ReturnType<typeof useShotBlockingControls>
}) {
  const { catalog, error, refresh, state, setState } = controls
  const { search, vendor, selection } = state
  const phase = spec.phase === 'initial' ? chatText('首图', 'Initial image') : chatText('垫图改图', 'Image editing')
  const available = shotQuestionCatalog(catalog || [], spec, before, after)
  const vendors = new Map(available.map(model => [model.vendor, model.vendorName || model.vendor]))
  const source = vendors.has(vendor) ? vendor : ''
  const terms = search.toLocaleLowerCase().trim().split(/\s+/u)
  const visible = available.filter(model => (!source || model.vendor === source) &&
    terms.every(term => [model.label, model.vendor, model.modelKey].join(' ').toLocaleLowerCase().includes(term)))
  const chosen = visible.find(model => shotModelId(model) === selection)
  return <section className="canvas-chat__question canvas-chat__shot-question" aria-label={chatText('选择站位图{1}模型', 'Choose a blocking model for {1}', phase)}>
    <p>{chatText('这次站位图的{1}用哪个模型？', 'Which model should handle this stage? ({1})', phase)}</p>
    {error ? <p role="status">{chatText('暂时无法读取生图模型。', 'Can’t load image models.')}<button type="button" onClick={refresh}>{chatText('重试', 'Retry')}</button></p>
      : !catalog ? <p role="status">{chatText('正在读取生图模型…', 'Loading image models…')}</p>
      : !available.length ? <p role="status">{chatText('当前没有可用于', 'No connected model for ')}{phase}{chatText('的已连接模型符合来源要求。', ' meets the source requirements.')}</p>
      : <>
        <label>{chatText('搜索站位图模型', 'Search blocking models')}<input type="search" value={search} placeholder={chatText('模型名称、标识或来源', 'Model name, ID or provider')}
          onChange={event => setState({ ...state, search: event.target.value })} /></label>
        <label>{chatText('筛选模型来源', 'Filter by provider')}<select value={source} onChange={event => setState({ ...state, vendor: event.target.value })}>
          <option value="">{chatText('全部来源', 'All providers')}</option>
          {[...vendors].map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label>{phase}{chatText('模型', ' model')}<select value={chosen ? selection : ''} onChange={event => setState({ ...state, selection: event.target.value })}>
          <option value="">{visible.length ? chatText('选择模型（{1} 项）', 'Choose a model ({1})', visible.length) : chatText('没有匹配的模型', 'No matching models')}</option>
          {visible.map(model => <option key={shotModelId(model)} value={shotModelId(model)}>{model.label}</option>)}
        </select></label>
      </>}
    <div className="canvas-chat__question-options">
      {!!available.length && <button type="button" disabled={disabled || !chosen} onClick={() => chosen && onChoose(chosen)}>{chatText('使用所选模型并继续', 'Use model and continue')}</button>}
      {onLater && <button type="button" disabled={disabled} onClick={onLater}>{chatText('稍后选择', 'Choose later')}</button>}
    </div>
  </section>
}
