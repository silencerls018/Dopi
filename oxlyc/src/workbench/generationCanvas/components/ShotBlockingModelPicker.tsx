import { chatText } from '../../../../electron/shared/canvasChatCopy'
import React from 'react'
import { getShotBlockingModelPreferences, setShotBlockingModelPreference } from '../../api/modelCatalogApi'
import { listShotModelOptions, useShotModelCatalog, shotModelId as identity, type ImageModel } from './shotModelCatalog'
import { parseShotBlockingModelChoice, setShotBlockingModelChoice, type ShotModelPhase } from '../../../../electron/shared/shotBlockingModelChoice'

async function loadModels() {
  const [options,preferences]=await Promise.all([listShotModelOptions(),getShotBlockingModelPreferences()])
  return {options,preferences}
}

function ShotModelFields({draft,disabled,onChange}:{draft:string;disabled?:boolean;onChange:(value:string)=>void}) {
  const hintId=React.useId()
  const {catalog,setCatalog,error,refresh}=useShotModelCatalog(loadModels)
  const [failed,setFailed]=React.useState<{phase:ShotModelPhase;option?:ImageModel}>()
  const [saving,setSaving]=React.useState(false)
  const mounted=React.useRef(false)
  React.useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false}},[])
  const draftChoices=parseShotBlockingModelChoice(draft)
  if (error) return <p role="status">{chatText('暂时无法读取图片模型和已保存的选择。', 'Can’t load image models or saved choices.')}<button type="button" onClick={refresh}>{chatText('重试', 'Retry')}</button></p>
  if (!catalog) return <p role="status">{chatText('正在读取图片模型…', 'Loading image models…')}</p>
  if (!catalog.options.length) return <p role="status">{chatText('暂无可用的站位图生图模型。请先在模型管理中连接支持生图的 API 或平台，并启用图片模型。', 'No blocking model available. Connect an image service in model settings and enable an image model.')}</p>
  const save=async (phase:ShotModelPhase,option?:ImageModel)=>{
    setSaving(true)
    setFailed(undefined)
    try {
      const preferred=await setShotBlockingModelPreference(phase,option ? {vendor:option.vendor,modelKey:option.modelKey} : null)
      if(mounted.current) setCatalog(current=>current && {...current,preferences:preferred})
    } catch {
      if(mounted.current) setFailed({phase,option})
    } finally {if(mounted.current) setSaving(false)}
  }
  return <><small>{chatText('只需选择本次用到的阶段。选择会保存在本机，换场或重开后继续沿用，也可以在聊天里指定。', 'Choose only the stages you need. Choices are saved on this device across scenes and restarts. You can also specify models in chat.')}</small>
    {(['initial','edit'] as const).map(phase=>{
    const candidates=catalog.options.filter(model=>model.imageTaskKinds.includes(phase==='initial'?'text_to_image':'image_edit'))
    const saved=catalog.preferences.selected[phase] ?? catalog.preferences.unavailable[phase]
    const selected=draftChoices[phase] ?? saved
    const label=phase==='initial'?chatText('首图模型', 'Initial image model'):chatText('垫图改图模型', 'Image editing model')
    const selectedOption=candidates.find(model=>identity(model)===identity(selected))
    const missing=!!selected && !selectedOption
    const otherSaved=!saving && saved && draftChoices[phase] && identity(saved)!==identity(selected)
      ? candidates.find(model=>identity(model)===identity(saved))?.label : undefined
    if (!candidates.length) return <div key={phase}><span>{label}</span><small>{chatText('暂无已连接且支持', 'No connected model supports ')}{phase==='initial'?chatText('文字生图', 'text to image'):chatText('垫图改图', 'image editing')}{chatText('的模型。', '.')}</small></div>
    return <div key={phase}><label><span>{label}</span>
      <select value={identity(selectedOption)} aria-describedby={hintId+phase} disabled={disabled || saving} onChange={event=>{
        const option=candidates.find(model=>identity(model)===event.target.value)
        onChange(setShotBlockingModelChoice(draft,phase,option))
        void save(phase,option)
      }}>
        <option value="">{chatText('未选择', 'Not selected')}</option>
        {candidates.map(model=><option key={identity(model)} value={identity(model)}>{model.label}</option>)}
      </select>
    </label><small id={hintId+phase}>{phase==='initial' ? chatText('按文字画出本场空间和人物的初始位置。', 'Draw the scene layout and initial character positions from text.') : chatText('用前镜站位图作底，调整人物和位置。', 'Adjust character positions using the previous shot as a reference.')}
      {missing && chatText('之前选择的模型已不可用，请重新选择。', 'The previous model is unavailable. Choose another.')}
      {selectedOption && otherSaved && chatText('本次使用草稿指定的模型，本机保存的是 {1}。', 'This draft uses its own model. The saved model is {1}.', otherSaved)}</small></div>
  })}
  {failed && <p role="alert">{chatText('本次草稿已更新，选择尚未保存。', 'Draft updated. Model selection was not saved.')}<button type="button" onClick={()=>void save(failed.phase,failed.option)}>{chatText('重试保存', 'Retry saving')}</button></p>}</>
}

export function ShotBlockingModelPicker({draft,disabled,onChange}:{draft:string;disabled?:boolean;onChange:(value:string)=>void}) {
  const [open,setOpen]=React.useState(false)
  const id=React.useId()
  return <div className="canvas-assistant__shot-models">
    <button type="button" aria-controls={id} aria-expanded={open} disabled={disabled} onClick={()=>setOpen(previous=>!previous)}>{chatText('选站位图模型', 'Choose blocking models')}</button>
    {open && <div id={id} role="group" aria-label={chatText('站位图模型', 'Blocking models')}><ShotModelFields draft={draft} disabled={disabled} onChange={onChange}/></div>}
  </div>
}
