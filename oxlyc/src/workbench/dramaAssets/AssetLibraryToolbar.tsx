import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  IconAdjustmentsHorizontal, IconChevronDown, IconCube, IconFolderSearch, IconFileText,
  IconMovie, IconPhotoStar, IconPlus, IconTool,
} from '@tabler/icons-react'
import { DotMatrixIcon } from '../../ui/app-shell/DotMatrixIcon'
import { BatchWritingEntry } from './PromptRewritePanel'
import { ProjectPromptSkillPicker } from './PromptSkillPicker'
import type { LibraryDocument } from './librarySession'

type ToolPanel = 'prop-review' | 'add' | 'supplement' | 'rewrite' | 'skill'
type Props = {
  projectId: string
  doc: LibraryDocument
  disabled: boolean
  hasAssets: boolean
  hasCandidates: boolean
  analysis: ReactNode
  preview: ReactNode
  scene: string
  sceneCanvas: ReactNode
  open: (panel: ToolPanel) => void
  review: () => void
  produceScene: () => void
  generateScene?: () => void
  generateProject?: () => void
}

// Don't scan the user's Skill directory until the quick picker is actually opened.
export function QuickWritingMenu({ projectId }: { projectId: string }) {
  const [expanded, setExpanded] = useState(false)
  return <details className="drama-quick-writing" data-library-menu onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary aria-label="写词 Skill" title="写词 Skill">
      <IconAdjustmentsHorizontal size={16} aria-hidden="true" /><span>写词 Skill</span>
    </summary>
    {expanded && <ProjectPromptSkillPicker key={projectId} projectId={projectId} />}
  </details>
}

export function AssetLibraryToolbar({
  projectId, doc, disabled, hasAssets, hasCandidates, analysis, preview, scene, sceneCanvas,
  open, review, produceScene, generateScene, generateProject,
}: Props) {
  const toolbar = useRef<HTMLDivElement>(null)
  const [toolsOpen, setToolsOpen] = useState(false)
  useLayoutEffect(() => {
    const row = toolbar.current
    const content = row?.closest('.drama-window-content')
    if (!toolsOpen || !row || !content) return
    // The floating library can be much shorter than the Electron viewport.
    const fit = () => {
      const remaining = content.getBoundingClientRect().bottom - row.getBoundingClientRect().bottom
      row.style.setProperty('--tools-space', Math.max(120, remaining - 8) + 'px')
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(content)
    observer.observe(row)
    content.addEventListener('scroll', fit)
    return () => {
      observer.disconnect()
      content.removeEventListener('scroll', fit)
    }
  }, [toolsOpen])
  const generate = scene ? generateScene : generateProject
  const optionalActions = <>
    {hasCandidates && <button onClick={review} aria-label="集中挑选定稿图" title="集中挑选定稿图">
      <IconPhotoStar size={16} aria-hidden="true" />挑选定稿图
    </button>}
    <button onClick={() => open('skill')}><IconFileText size={16} aria-hidden="true" />分析剧本</button>
  </>
  return <div ref={toolbar} className="drama-views" role="group" aria-label="资产制作">
    <div className="drama-view-tools">
      {preview}
      <BatchWritingEntry key={projectId} projectId={projectId} disabled={!hasAssets} open={() => open('rewrite')} />
      {analysis}
      {!preview && optionalActions}
    </div>
    <div className="drama-view-actions">
      <button disabled={disabled} title="添加角色、场景或道具" onClick={() => open('add')}>
        <IconPlus size={16} aria-hidden="true" />添加资产
      </button>
      <details className="drama-production-tools" data-library-menu
        onToggle={event => {
          if (event.target !== event.currentTarget) return
          setToolsOpen(event.currentTarget.open)
          if (event.currentTarget.open) return
          const picker = event.currentTarget.querySelector('details')
          if (picker) picker.open = false
        }}
        onBlur={event => {
          const next = event.relatedTarget
          const view = event.currentTarget.ownerDocument.defaultView
          if (view && next instanceof view.Node && !event.currentTarget.contains(next)) event.currentTarget.open = false
        }}>
        <summary><IconTool size={16} aria-hidden="true" />制作工具<IconChevronDown size={14} aria-hidden="true" /></summary>
        <div className="drama-production-menu" onClick={event => {
          const target = event.target as Element
          if (!target.closest('button') || target.closest('.drama-quick-writing')) return
          const menu = event.currentTarget.closest('details')
          if (!menu) return
          menu.open = false
          menu.querySelector('summary')?.focus()
        }}>
          {scene && <button onClick={produceScene}><IconMovie size={16} aria-hidden="true" />制作本场</button>}
          {sceneCanvas}
          {preview && optionalActions}
          {!!doc.library.scenes.length && <button aria-label="补漏" title="按场次检查并补充遗漏的资产" onClick={() => open('supplement')}>
            <IconFolderSearch size={16} aria-hidden="true" />资产补漏
          </button>}
          {doc.library.assets.some(a => !a.archived && a.propProduction) &&
            <button onClick={() => open('prop-review')}><IconCube size={16} aria-hidden="true" />道具制作取舍</button>}
          {scene && generateProject && <button disabled={disabled} onClick={generateProject}>
            <DotMatrixIcon name="generation" size={16} />生成全剧缺失素材
          </button>}
          <QuickWritingMenu projectId={projectId} />
        </div>
      </details>
      {hasAssets && (generate
        ? <button className="primary drama-generate-missing" disabled={disabled} onClick={generate}>
          <DotMatrixIcon name="generation" size={17} />{scene ? '生成本场缺失素材' : '生成全剧缺失素材'}
        </button>
        : <span className="drama-all-approved">{scene ? '本场素材已定稿' : '全剧素材已定稿'}</span>)}
    </div>
  </div>
}
