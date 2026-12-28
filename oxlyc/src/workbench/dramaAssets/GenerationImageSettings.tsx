import { assetText } from './assetText'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import InlineParameterBar from '../generationCanvas/nodes/InlineParameterBar'
import type { useDramaImageParameters } from './useDramaImageParameters'

export function GenerationImageSettings({ parameters, studio, disabled, workspaceDialog, hasReferences, hasOutfitImage, turnaround }: {
  parameters: ReturnType<typeof useDramaImageParameters>
  studio: boolean
  disabled: boolean
  workspaceDialog: HTMLDialogElement | null
  hasReferences: boolean
  hasOutfitImage: boolean
  turnaround: boolean
}) {
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const { barProps, unsupportedReferences, mixedModes, unsupportedTurnaround } = parameters
  return <>
    <fieldset className="drama-image-parameters" disabled={disabled}>
      <legend>{studio ? assetText('出图设置') : assetText('图片模型与出图参数')}</legend>
      {barProps.modelOptions.length ? <div className="node-inline-composer__parameters">
        <InlineParameterBar {...barProps}
          separateOutputs={studio ? { modelLabel: assetText('图片模型'), countLabel: value => assetText('每项 ') + value + assetText(' 张') } : undefined} portalTarget={host} />
      </div> : <p role="status">{barProps.modelCatalogStatus.message}</p>}
      {parameters.frames.message && <small role="status">{parameters.frames.message}</small>}
      {parameters.resetAspect && <small><button type="button" onClick={parameters.resetAspect}>{assetText('恢复默认画幅')}</button></small>}
      {unsupportedReferences && !turnaround && !(studio && hasOutfitImage) && <small role="status">{studio && !hasReferences
        ? assetText('这个模型需要底图。请选择图片，或换用支持文字生图的模型。') : hasOutfitImage
        ? assetText('当前模型无法接收本批全部参考图。图片换装需要同时传入角色原型图和服装图，请更换支持多图参考的图片模型。')
        : assetText('当前模型无法使用本批参考图，请更换支持对应参考图数量的图片模型。')}</small>}
      {mixedModes && !studio && <small>{assetText('本批包含有参考图和无参考图的资产，每项按自己的参考图匹配出图模式。')}</small>}
      {unsupportedTurnaround && <small role="status">{assetText('请选择同时支持定稿图和提示词的图片模型。')}</small>}
    </fieldset>
    {workspaceDialog && createPortal(<div className="drama-parameter-popovers" ref={setHost} />, workspaceDialog)}
  </>
}
