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
  if (error) return <p role="status">暂时无法读取图片模型和已保存的选择。<button type="button" onClick={refresh}>重试</button></p>
  if (!catalog) return <p role="status">正在读取图片模型…</p>
  if (!catalog.options.length) return <p role="status">暂无可用的站位图生图模型。请先在模型管理中连接支持生图的 API 或平台，并启用图片模型。</p>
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
  return <><small>只需选择本次用到的阶段。选择会保存在本机，换场或重开后继续沿用，也可以在聊天里指定。</small>
    {(['initial','edit'] as const).map(phase=>{
    const candidates=catalog.options.filter(model=>model.imageTaskKinds.includes(phase==='initial'?'text_to_image':'image_edit'))
    const saved=catalog.preferences.selected[phase] ?? catalog.preferences.unavailable[phase]
    const selected=draftChoices[phase] ?? saved
    const label=phase==='initial'?'首图模型':'垫图改图模型'
    const selectedOption=candidates.find(model=>identity(model)===identity(selected))
    const missing=!!selected && !selectedOption
    const otherSaved=!saving && saved && draftChoices[phase] && identity(saved)!==identity(selected)
      ? candidates.find(model=>identity(model)===identity(saved))?.label : undefined
    if (!candidates.length) return <div key={phase}><span>{label}</span><small>暂无已连接且支持{phase==='initial'?'文字生图':'垫图改图'}的模型。</small></div>
    return <div key={phase}><label><span>{label}</span>
      <select value={identity(selectedOption)} aria-describedby={hintId+phase} disabled={disabled || saving} onChange={event=>{
        const option=candidates.find(model=>identity(model)===event.target.value)
        onChange(setShotBlockingModelChoice(draft,phase,option))
        void save(phase,option)
      }}>
        <option value="">未选择</option>
        {candidates.map(model=><option key={identity(model)} value={identity(model)}>{model.label}</option>)}
      </select>
    </label><small id={hintId+phase}>{phase==='initial' ? '按文字画出本场空间和人物的初始位置。' : '用前镜站位图作底，调整人物和位置。'}
      {missing && '之前选择的模型已不可用，请重新选择。'}
      {selectedOption && otherSaved && '本次使用草稿指定的模型，本机保存的是 '+otherSaved+'。'}</small></div>
  })}
  {failed && <p role="alert">本次草稿已更新，选择尚未保存。<button type="button" onClick={()=>void save(failed.phase,failed.option)}>重试保存</button></p>}</>
}

export function ShotBlockingModelPicker({draft,disabled,onChange}:{draft:string;disabled?:boolean;onChange:(value:string)=>void}) {
  const [open,setOpen]=React.useState(false)
  const id=React.useId()
  return <div className="canvas-assistant__shot-models">
    <button type="button" aria-controls={id} aria-expanded={open} disabled={disabled} onClick={()=>setOpen(previous=>!previous)}>选站位图模型</button>
    {open && <div id={id} role="group" aria-label="站位图模型"><ShotModelFields draft={draft} disabled={disabled} onChange={onChange}/></div>}
  </div>
}
