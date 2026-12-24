import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconInfoCircle, IconChevronDown } from '@tabler/icons-react'
import { cn } from '../../../utils/cn'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useReducedMotion, motion } from 'framer-motion'
import { useCanvasPerformanceStore } from '../../../media/canvasPerformanceStore'

// 节点浮动工具栏的**单一共享实现**（P1 收口）：图片编辑 / 视频抽帧 / 全景 / 下载三+条以前是三份
// 几乎一字不差的拷贝、且各自带一堆 token 违规（rgba 硬编码 / gap-[7px] / 图标 16/1.8…）。这里一次性
// 做成 token 合规的容器 + 按钮原子，所有浮条改用它。规范见 docs/design/oxlyc-design-system.md §2/§6。
//
// 几何：浮在节点标题上方、反向缩放抵消画布 zoom（恒定屏幕尺寸，缩放也看得清），transform-origin 贴工具栏底边。
// 标题自身离节点 6px、最小高度 24px；标题之上的间距按 zoom 反算，保证屏幕上始终是 10px，
// 不会缩小时重新贴住标题，也不会放大时被拉得过远。

const ICON = { size: 16, stroke: 1.6 } as const
const NODE_TITLE_STACK_PX = 6 + 24
const TOOLBAR_TITLE_GAP_SCREEN_PX = 10

function categoryStrip(stage: Element | null) {
  // Only the strip covers the canvas. Its centering wrapper spans the entire row.
  for (const control of stage?.parentElement?.children ?? []) {
    if (control.classList.contains('canvas-category-navigation')) return control.querySelector('.canvas-category-strip')
  }
}

function alignOpenToolbarMenu(toolbar: HTMLElement, toolbarLeft: number, left: number, right: number, stage?: DOMRect) {
  const menu = toolbar.querySelector<HTMLElement>('.node-toolbar__menu')
  const trigger = menu?.parentElement
  if (!menu || !trigger) return
  const centered = toolbarLeft + toolbar.clientLeft + trigger.offsetLeft + (trigger.offsetWidth - menu.offsetWidth) / 2
  menu.style.marginLeft = Math.round(Math.max(left, Math.min(centered, right - menu.offsetWidth)) - centered) + 'px'
  const anchor = trigger.getBoundingClientRect()
  const below = Math.max(0, Math.min(stage?.bottom ?? innerHeight, innerHeight) - anchor.bottom - 20)
  const above = Math.max(0, anchor.top - Math.max(stage?.top ?? 0, 0) - 20)
  const flip = below < menu.scrollHeight + 2 && above > below
  menu.style.top = flip ? 'auto' : 'calc(100% + 12px)'
  menu.style.bottom = flip ? 'calc(100% + 12px)' : 'auto'
  menu.style.maxHeight = (flip ? above : below) + 'px'
}

export function FloatingToolbarShell({ ariaLabel, children, visible = true, className, keepAboveNode }: {
  ariaLabel: string; children: React.ReactNode; visible?: boolean; className?: string; keepAboveNode?: boolean
}): JSX.Element {
  const performanceMode = useCanvasPerformanceStore((state) => state.enabled)
  const reducedMotion = useReducedMotion()
  // Keep compensating for canvas zoom until the exit fade unmounts the toolbar.
  const canvasZoom = useGenerationCanvasStore((state) => state.canvasZoom)
  const canvasOffset = useGenerationCanvasStore((state) => visible ? state.canvasOffset : null)
  const groups = useGenerationCanvasStore(state => visible ? state.groups : null)
  const ref = React.useRef<HTMLDivElement>(null)
  const safeCanvasZoom = Math.max(canvasZoom || 1, 0.01)
  const align = React.useCallback(() => {
    if (!visible) return
    const toolbar = ref.current
    if (!toolbar?.parentElement) return
    const stageElement = toolbar.closest<HTMLElement>('.generation-canvas-v2__stage')
    // Drag previews update the parent's transform every frame. The toolbar is
    // hidden then, so don't force layout just to discover we don't need it.
    if (stageElement?.dataset.dragging === 'true') return
    const node = toolbar.parentElement.getBoundingClientRect()
    const stage = stageElement?.getBoundingClientRect()
    const start = Math.max(0, stage?.left ?? 0) + 8
    const end = Math.min(window.innerWidth, stage?.right ?? window.innerWidth) - 8
    toolbar.style.setProperty('--node-toolbar-available-width', Math.max(0, end - start) + 'px')
    const width = toolbar.offsetWidth
    const left = node.left + node.width / 2 - width / 2
    const clamped = Math.max(start, Math.min(left, end - width))
    const top = node.top - NODE_TITLE_STACK_PX * safeCanvasZoom - TOOLBAR_TITLE_GAP_SCREEN_PX - toolbar.offsetHeight
    let shiftY = 0
    if (stage && node.bottom > stage.top && node.top < stage.bottom && node.right > stage.left && node.left < stage.right) {
      let topLimit = stage.top + 8
      const strip = categoryStrip(stageElement)?.getBoundingClientRect()
      if (strip && clamped < strip.right && clamped + width > strip.left) topLimit = Math.max(topLimit, strip.bottom + 6)
      shiftY = Math.max(0, Math.min(topLimit, stage.bottom - toolbar.offsetHeight - 8) - top)
      // The first row may share a screen-space band with its group title.
      // Only measure the selected member's ancestors, never all canvas labels.
      if (groups?.length && stageElement) {
        const id = toolbar.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId
        let group = id ? groups.find(g => g.nodeIds.includes(id)) : undefined
        let above = top + shiftY
        let below = above
        const visited = new Set<string>()
        while (group && !visited.has(group.id)) {
          visited.add(group.id)
          const header = stageElement.querySelector(
            `[data-group-id="${CSS.escape(group.id)}"] .generation-canvas-v2__group-box-label`,
          )?.getBoundingClientRect()
          if (header && clamped < header.right && clamped + width > header.left &&
            above < header.bottom + 6 && above + toolbar.offsetHeight > header.top - 6) {
            above = header.top - toolbar.offsetHeight - 6
            below = Math.max(below, header.bottom + 6)
          }
          const parentId = group.parentGroupId
          group = parentId ? groups.find(g => g.id === parentId) : undefined
        }
        shiftY = (above >= topLimit ? above : below) - top
      }
      // When a short strip shows a report, a wrapped, top-clamped toolbar can mask all of its actions.
      if (keepAboveNode) shiftY = Math.min(shiftY, node.top - top - toolbar.offsetHeight - 6)
    }
    toolbar.style.setProperty('--node-toolbar-offset', Math.round(clamped - left) / safeCanvasZoom + 'px, ' + Math.round(shiftY) / safeCanvasZoom + 'px')
    alignOpenToolbarMenu(toolbar, clamped, start, end, stage)
  }, [visible, safeCanvasZoom, groups, keepAboveNode])
  React.useLayoutEffect(align, [align, canvasZoom, canvasOffset])
  React.useLayoutEffect(() => {
    const toolbar = ref.current
    if (!visible || !toolbar) return
    const observer = new ResizeObserver(align)
    observer.observe(toolbar)
    const mutations = new MutationObserver(align)
    mutations.observe(toolbar, { childList: true, subtree: true })
    if (toolbar.parentElement) mutations.observe(toolbar.parentElement, { attributes: true, attributeFilter: ['style'] })
    const stage = toolbar.closest('.generation-canvas-v2__stage')
    if (stage) {
      observer.observe(stage)
      const strip = categoryStrip(stage)
      if (strip) observer.observe(strip)
      mutations.observe(stage, { attributes: true, attributeFilter: ['data-dragging'] })
    }
    window.addEventListener('resize', align)
    return () => { observer.disconnect(); mutations.disconnect(); window.removeEventListener('resize', align) }
  }, [align, visible])
  const toolbarBottomOffset = NODE_TITLE_STACK_PX + TOOLBAR_TITLE_GAP_SCREEN_PX / safeCanvasZoom
  return (
    <motion.div
      ref={ref}
      initial={performanceMode || reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: visible ? 1 : 0 }}
      transition={{ duration: performanceMode || reducedMotion ? 0 : .12 }}
      className={cn(
        'absolute left-1/2 z-[12]',
        'inline-flex flex-wrap items-center gap-1 min-h-9 p-1.5',
        'border border-oxlyc-line rounded-oxlyc-lg',
        'bg-oxlyc-paper',
        // 画布上**任何**节点被拖动时隐身（用户 2026-08-08 提、08-09 扩到全画布）：工具条跟着飞、
        // 或杵在原地看着别人被拖走，都脏。用 visibility 不卸载——松手要原样回来，也不丢按钮忙态。
        // 状态源见 canvasDraggingFlag（stage 上的 data-dragging）。
        'group-data-[dragging=true]/canvas:invisible',
        className,
      )}
      data-node-floating-toolbar="true"
      aria-hidden={!visible}
      {...(!visible ? { inert: '' } as Record<string, string> : {})}
      style={{
        bottom: `calc(100% + ${toolbarBottomOffset}px)`,
        transform: `translate(var(--node-toolbar-offset, 0px, 0px)) translateX(-50%) scale(${1 / safeCanvasZoom})`,
        width: 'max-content',
        maxWidth: 'var(--node-toolbar-available-width, calc(100vw - 16px))',
        transformOrigin: 'bottom center',
        pointerEvents: visible ? 'auto' : 'none',
      }}
      role="toolbar"
      aria-label={ariaLabel}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {children}
    </motion.div>
  )
}

const buttonBase = cn(
  'inline-flex items-center justify-center min-h-8 rounded-oxlyc-sm border-0 cursor-pointer',
  'text-body-sm leading-none whitespace-nowrap',
  'transition-colors duration-[var(--oxlyc-transition-fast)]',
  'disabled:opacity-45 disabled:cursor-wait',
)
const variantClass = (accent?: boolean) =>
  accent ? 'text-oxlyc-accent hover:bg-oxlyc-accent-soft' : 'bg-transparent text-oxlyc-ink-80 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink'

type ToolbarButtonProps = {
  icon: React.ReactNode
  label?: string
  accent?: boolean
  disabled?: boolean
  ariaBusy?: boolean
  title?: string
  ariaLabel?: string
  onClick?: (event: React.MouseEvent) => void
}

/** 带文字的工具栏按钮（定妆 / 裁剪 / 下载 / 抽首帧…）。 */
export function ToolbarButton({ icon, label, accent, disabled, ariaBusy, title, ariaLabel, onClick }: ToolbarButtonProps): JSX.Element {
  return (
    <button
      type="button"
      className={cn(buttonBase, 'node-toolbar__button gap-1.5 px-3', accent && 'font-medium', variantClass(accent))}
      title={title}
      aria-label={ariaLabel ?? label}
      aria-busy={ariaBusy || undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      {label ? <span>{label}</span> : null}
    </button>
  )
}

/** 仅图标的工具栏按钮（方形）。 */
export function ToolbarIconButton({ icon, disabled, title, ariaLabel, onClick }: Omit<ToolbarButtonProps, 'label' | 'accent'>): JSX.Element {
  return (
    <button
      type="button"
      className={cn(buttonBase, 'node-toolbar__button node-toolbar__icon-button w-8', variantClass(false))}
      title={title}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
    </button>
  )
}

/** 竖分隔线。 */
export function ToolbarDivider(): JSX.Element {
  return <span className="node-toolbar__divider w-px h-5 bg-oxlyc-line" aria-hidden />
}

export type ToolbarMenuItem = {
  icon: React.ReactNode
  label: string
  disabled?: boolean
  onClick: () => void
}

/** 分组下拉（切图▾ / 变换▾）：向下展开，自带点外关闭。 */
export function ToolbarMenu({ icon, label, items, disabled, chevron }: { icon: React.ReactNode; label: string; items: ToolbarMenuItem[]; disabled?: boolean; chevron?: React.ReactNode }): JSX.Element {
  const [open, setOpen] = React.useState(false)
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (!open) return undefined
    const onDown = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false)
    }
    // 捕获阶段：浮条外壳 onPointerDown stopPropagation（防画布平移）会截断冒泡，导致点另一个菜单按钮时
    // 本菜单的「点外关闭」收不到事件 → 两个下拉同时开、互相遮挡。捕获在 stopPropagation 之前触发，绕过它。
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [open])
  return (
    <div ref={ref} className="relative inline-flex" onKeyDown={(event) => {
      if (event.key !== 'Escape' || !open) return
      event.stopPropagation()
      setOpen(false)
      ref.current?.querySelector('button')?.focus()
    }}>
      <button
        type="button"
        className={cn(buttonBase, 'node-toolbar__button gap-1 px-3', variantClass(false), open && 'bg-oxlyc-ink-05 text-oxlyc-ink')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        {icon}
        <span>{label}</span>
        {chevron ?? <IconChevronDown size={13} stroke={1.6} aria-hidden />}
      </button>
      {open && !disabled ? (
        <div
          className={cn(
            // Normally opens toward the node. The shell flips and scrolls it at the stage edges.
            'node-toolbar__menu absolute left-1/2 -translate-x-1/2 top-[calc(100%+6px)] z-[13]',
            'inline-flex flex-col gap-0.5 min-w-max overflow-y-auto overscroll-contain p-1',
            'border border-oxlyc-line rounded-oxlyc bg-oxlyc-paper shadow-oxlyc-md',
          )}
          role="menu"
          onPointerDown={(event) => event.stopPropagation()}
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={cn(buttonBase, 'node-toolbar__menu-item gap-2 px-2.5 justify-start w-full', variantClass(false))}
              disabled={item.disabled}
              onClick={() => { item.onClick(); setOpen(false) }}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/**
 * 「生成记录」按钮。原先住在卡片右上角，是 `bg-oxlyc-paper/[0.82]` 半透明**常驻**盖在图上的
 * （条件是 hasResult，跟选中/hover 无关）——设计系统 §1.5：动作不许压在内容上。
 * 2026-08-04 迁进浮动工具栏的「看和拿」组：工具栏浮在卡片**上方**，不遮画面。
 *
 * ⚠️ 这条工具栏是「**选中**才出」，不是「hover 才出」——门是
 * `selected && !isMultiSelectActive && !readOnly`（见 BaseGenerationNode）。
 * 光把鼠标移上去不出现，得单击选中节点。最初这里写的是「hover 浮条」，
 * 2026-08-04 对着渲染条件复核时改正——注释写错会让下一个人按错的前提做判断。
 *
 * 它是 ProvenancePanel 的**唯一入口**，所以只能搬不能删。一份定义、**四处**复用：
 * 图片与图编辑（同一条 NodeImageEditToolbar）/ 视频（NodeVideoFrameToolbar）/
 * 全景（BaseGenerationNode）/ 其余结果（NodeResultDownloadButton）。不留近似拷贝（P1）。
 */
export function ToolbarProvenanceButton({ onOpen, icon }: { onOpen: () => void; icon?: React.ReactNode }): JSX.Element {
  const { t } = useTranslation()
  return (
    <ToolbarIconButton
      icon={icon ?? <IconInfoCircle size={ICON.size} stroke={ICON.stroke} />}
      title={t('generationCommon.provenance.actionTitle')}
      ariaLabel={t('generationCommon.provenance.view')}
      onClick={onOpen}
    />
  )
}

/** 工具栏内统一图标尺寸（§6 节点浮动工具栏：16/1.6）。 */
export const TOOLBAR_ICON = ICON
