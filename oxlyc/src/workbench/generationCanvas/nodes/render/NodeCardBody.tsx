import React from 'react'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import type { ImageMeasurements } from '../nodeMediaMeasurements'
import CharacterCardNode from './CharacterCardNode'
import SceneCardNode from './SceneCardNode'
import PropCardNode from './PropCardNode'
import AudioStripNode from './AudioStripNode'
// 画板 body 懒加载：它链到 WhiteboardModal→Leafer 画布(重)，只在画布真有画板节点时才拉。
const WhiteboardCardBody = React.lazy(() => import('../whiteboard/WhiteboardCardBody'))

/**
 * 卡片式 body 分发（从 BaseGenerationNode 抽出，R9 治巨壳 + 收口）。
 * 非 shots 分类的节点（角色/场景/道具/音频/画板）共用同一外壳，只在中间换各自的 body 组件，
 * 接收外壳的共用媒体手势，避免预览绑定落在被隐藏的普通 preview div 上。
 * renderKind 真相源见 resolveRenderKind。
 */
export function NodeCardBody({
  renderKind,
  node,
  readOnly,
  measurements,
  mediaRef,
  mediaProps,
}: {
  renderKind: string | undefined
  node: GenerationCanvasNode
  readOnly: boolean
  measurements?: ImageMeasurements
  mediaRef?: React.RefCallback<HTMLElement>
  mediaProps?: Pick<React.HTMLAttributes<HTMLDivElement>, 'onDoubleClick'>
}): React.JSX.Element {
  return (
    <div ref={mediaRef} {...mediaProps} data-focus-body="card" data-audio-readonly={renderKind === 'audio-strip' && readOnly || undefined}
      className={renderKind === 'audio-strip' ? 'w-full h-full overflow-visible' : 'w-full h-full rounded-oxlyc shadow-oxlyc-md overflow-hidden ring-1 ring-inset ring-oxlyc-line'}>
      {renderKind === 'character-card' && <CharacterCardNode node={node} readOnly={readOnly} {...measurements} />}
      {renderKind === 'scene-card' && <SceneCardNode node={node} readOnly={readOnly} {...measurements} />}
      {renderKind === 'prop-card' && <PropCardNode node={node} readOnly={readOnly} {...measurements} />}
      {renderKind === 'audio-strip' && <AudioStripNode node={node} />}
      {renderKind === 'whiteboard-card' && (
        <React.Suspense fallback={<div className='h-full w-full bg-oxlyc-paper' />}>
          <WhiteboardCardBody node={node} readOnly={readOnly} />
        </React.Suspense>
      )}
    </div>
  )
}
