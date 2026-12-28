import { chatText } from '../../../../electron/shared/canvasChatCopy'
import React from 'react'
import { IconBooks, IconLayoutGrid, IconLibrary, IconMovie, IconPhoto, IconSearch, IconWand } from '@tabler/icons-react'
import type { CanvasAssistantAttachment } from '../../../../electron/shared/canvasAttachments'
import type { CanvasAttachmentAction } from '../../../../electron/shared/canvasAssistantQueue'
import { isBoundWritingSkillId } from '../../../../electron/shared/boundWritingSkillId'
import type { NativeCanvasSkill } from '../agent/nativeCanvasClient'
import { canvasSkillName } from '../agent/messageWritingSkill'
import { attachmentActions, pinnedAttachment } from '../agent/attachmentActions'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { SkillMenu } from './CanvasSkillPicker'
import { placeCanvasSkillMenu } from './canvasSkillPlacement'
import '../styles/canvasAttachmentActions.css'

const actions = {
  readScript: ['读剧本', 'Read script', IconBooks, '梳理故事，识别到场次时按场建立视频提示词草稿，不生成视频'],
  optimize: ['优化提示词', 'Optimize prompt', IconWand, '结合原图和节点原词优化，保留原节点'],
  reverse: ['反推提示词', 'Image to prompt', IconSearch, '分析图片，反推尽可能还原原图的提示词'],
  assets: ['拆资产', 'Extract assets', IconLibrary, '从剧本拆解角色、场景和道具，接入全剧资产库'],
  storyboard: ['拆分镜', 'Storyboard', IconLayoutGrid, '选择已安装的分镜 Skill 后发送'],
  imageNodes: ['铺图片节点', 'Image nodes', IconPhoto, '按原文顺序把每条提示词放入独立图片节点，不生成图片'],
  videoNodes: ['铺视频节点', 'Video nodes', IconMovie, '按原文顺序把每条提示词放入独立视频节点，不生成视频'],
} as const

export type AttachmentRequest = {
  attachmentAction?: CanvasAttachmentAction
  attachments: CanvasAssistantAttachment[]
  nativeSkill?: { id: string; name: string }
}

type Props = {
  projectId: string; canvasId: string; en: boolean; disabled: boolean
  files: CanvasAssistantAttachment[]; pin?: string
  skills: NativeCanvasSkill[]; importing: boolean; error: string
  importSkill: (kind: 'file' | 'directory') => Promise<unknown>
  send: (label: string, request: AttachmentRequest) => void
  fallback?: (preparing: boolean, reviewVideo?: () => void) => React.ReactNode
}

export function CanvasAttachmentActions({ projectId, canvasId, en, disabled, files, pin, skills, importing, error, importSkill, send, fallback }: Props) {
  const nodeId = files.length ? files.length === 1 ? files[0].source?.nodeId : undefined : pin
  const node = useGenerationCanvasStore(state => nodeId ? state.nodes.find(item => item.id === nodeId) : undefined)
  const available = attachmentActions(files, node)
  const [menu, setMenu] = React.useState<'assets' | 'storyboard'>()
  const [preparing, setPreparing] = React.useState(false)
  const [problem, setProblem] = React.useState('')
  const root = React.useRef<HTMLDivElement>(null)
  const id = React.useId()
  const active = React.useRef(false)
  const pending = React.useRef(false)
  React.useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  React.useEffect(() => {
    if (!menu) return
    const dismiss = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setMenu(undefined) }
    window.addEventListener('pointerdown', dismiss, true)
    return () => window.removeEventListener('pointerdown', dismiss, true)
  }, [menu])
  const close = () => {
    root.current?.querySelector<HTMLButtonElement>('[aria-expanded=true]')?.focus({ preventScroll: true })
    setMenu(undefined)
  }
  const run = async (action: CanvasAttachmentAction | 'reviewVideo', skill?: NativeCanvasSkill, chosen?: CanvasAssistantAttachment) => {
    if (disabled || importing || pending.current) return
    setProblem('')
    if (action === 'storyboard' && !skill || action === 'assets' && files.length > 1 && !chosen) {
      setMenu(menu === action ? undefined : action)
      return
    }
    setMenu(undefined)
    pending.current = true
    try {
      if (!files.length) setPreparing(true)
      const attachments = chosen ? [chosen] : files.length ? files : node ? [await pinnedAttachment(node, projectId, canvasId)] : []
      if (!active.current) return
      if (node && !files.length) {
        const current = useGenerationCanvasStore.getState().nodes.find(n => n.id === node.id)
        if (!current || current.result?.id !== node.result?.id || current.result?.url !== node.result?.url || current.prompt !== node.prompt || current.contentJson !== node.contentJson)
          throw new Error(chatText('节点内容已变化，请检查后再试。', 'Node content changed. Check before retrying.'))
      }
      if (action === 'reviewVideo') {
        send(en ? 'Review the referenced video node and sample the clip. Compare the frames with the prompt, state what you could verify, and suggest improvements in chat only.'
          : '请核对所引用视频节点的原提示词，抽帧查看当前成片，对比实际画面与原词，给出具体修改建议。说明看到了哪些片段，无法查看时如实说明，仅在聊天中回复。', { attachments })
        return
      }
      send(actions[action][en ? 1 : 0], { attachmentAction: action, attachments,
        ...(skill && { nativeSkill: { id: skill.id, name: canvasSkillName(skill) } }) })
    } catch (reason) {
      if (active.current) setProblem(reason instanceof Error ? reason.message : String(reason))
    } finally {
      pending.current = false
      if (active.current) setPreparing(false)
    }
  }
  if (!available.length) {
    if (files.length || !node || node.kind === 'text' || node.kind === 'image' || node.result?.type === 'image') return null
    return <>
      {fallback?.(preparing, node.result?.type === 'video' && node.result.url ? () => void run('reviewVideo') : undefined)}
      {problem && <div className="canvas-assistant__native-error" role="alert">{problem}</div>}
    </>
  }
  const choices = skills.filter(skill => !isBoundWritingSkillId(skill.id))
  return <div ref={root} className="canvas-assistant__shortcuts"
    onKeyDown={event => { if (menu && event.key === 'Escape') { event.stopPropagation(); close() } }}>
    <div className="canvas-assistant__action-row" data-script-actions={available.includes('readScript') || undefined}>
      {available.map(action => {
        const [zh, english, Icon, hint] = actions[action]
        const picker = action === 'storyboard' || action === 'assets' && files.length > 1
        return <button key={action} type="button" title={en ? english : hint} disabled={disabled || preparing || importing}
          aria-haspopup={picker ? 'dialog' : undefined} aria-expanded={picker ? menu === action : undefined}
          aria-controls={menu === action ? id : undefined} onClick={() => void run(action)}>
          <Icon size={14} aria-hidden="true" />{en ? english : zh}</button>
      })}
    </div>
    {problem && <div className="canvas-assistant__native-error" role="alert">{problem}</div>}
    {menu === 'storyboard' && <SkillMenu id={id} skills={choices} skillId="" close={close}
      storyboard={{ importing, upload: kind => { void importSkill(kind) }, error }}
      onSkillChange={next => {
        const skill = choices.find(item => item.id === next)
        if (skill) void run('storyboard', skill)
      }} />}
    {menu === 'assets' && <div ref={placeCanvasSkillMenu} role="dialog" id={id} aria-label={chatText('选择要拆资产的剧本', 'Select a script to extract assets')} className="canvas-assistant__skill-menu">
      <div className="canvas-assistant__skill-results"><h3>{chatText('选择一份剧本拆资产', 'Select a script to extract assets')}</h3>
        {files.map(file => <button type="button" key={file.id} className="canvas-assistant__source-pick"
          disabled={disabled || preparing} onClick={() => void run('assets', undefined, file)}>{file.fileName}</button>)}
        <button type="button" className="canvas-assistant__source-pick" onClick={close}>{chatText('取消', 'Cancel')}</button>
      </div>
    </div>}
  </div>
}
