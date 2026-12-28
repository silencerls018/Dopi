import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

function source(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')
}

describe('generation canvas control structure', () => {
  it('does not allow scene-switcher labels to become browser text selections', () => {
    const switcher = source('./CanvasSceneSwitcher.tsx')
    expect(switcher).toContain("import './canvasSceneSwitcher.css'")
    expect(switcher).toContain('className="canvas-scene-switcher"')
    const rules = /\.canvas-scene-switcher\s*\{([^}]+)\}/.exec(source('./canvasSceneSwitcher.css'))?.[1]
    expect(rules).toMatch(/\buser-select:\s*none\s*;/)
  })

  it('keeps viewport panning independent from connection cancellation', () => {
    const viewportGestures = source('./useCanvasViewportGestures.ts')

    expect(viewportGestures).not.toContain('cancelConnection')
    expect(viewportGestures).not.toContain('pendingConnectionSourceId')
  })

  it('only completes drag-to-connect from a primary pointer-up', () => {
    const dragToConnect = source('./useDragToConnect.ts')
    const viewportGestures = source('./useCanvasViewportGestures.ts')

    expect(dragToConnect).toContain('shouldFinishCanvasConnection(event.button, event.defaultPrevented)')
    expect(viewportGestures).toContain('resolveCanvasPanButtonFromMove')
    expect(viewportGestures).toContain('isCanvasPanButtonHeld')
    // 空格中途松手只收尾「空格发起的」那次平移——裸左键平移不能被它打断（08-08 语义）。
    expect(viewportGestures).toContain('panStartRef.current?.spaceInitiated')
    expect(viewportGestures).toMatch(
      /const handlePointerUp[\s\S]*?if \(!isPanningRef\.current\) return[\s\S]*?if \(event\.button === 0\) event\.preventDefault\(\)/,
    )
  })

  it('cleans both pan and marquee state on pointer cancellation', () => {
    const pointerInteractions = source('./useCanvasPointerInteractions.ts')
    const generationCanvas = source('./GenerationCanvas.tsx')

    expect(pointerInteractions).toContain('onPointerCancel')
    expect(generationCanvas).toContain('onPointerCancel={handleStagePointerCancel}')
    expect(generationCanvas).toContain('pointer.onPointerCancel(event)')
  })

  it('keeps the connection visibility toggle wired to the navigation stack', () => {
    const generationCanvas = source('./GenerationCanvas.tsx')
    const navigationStack = source('./CanvasNavigationStack.tsx')
    const canvasStyles = source('../styles/generationCanvas.css')

    expect(generationCanvas).not.toContain('CanvasGestureHint')
    expect(generationCanvas).not.toContain('<CanvasToolbar')
    expect(navigationStack).toContain("generationCommon.navigation.hideEdges")
    expect(navigationStack).toContain("generationCommon.navigation.showEdges")
    expect(canvasStyles).not.toContain('generation-canvas-v2__gesture-hint')
  })

  it('offers both deterministic tidy layouts from an upward-opening menu', () => {
    const navigationStack = source('./CanvasNavigationStack.tsx')

    expect(navigationStack).toContain("choose('type')")
    expect(navigationStack).toContain("choose('flow')")
    expect(navigationStack).toContain('generationCommon.navigation.tidyByType')
    expect(navigationStack).toContain('generationCommon.navigation.tidyByFlow')
    expect(navigationStack).toContain('absolute bottom-full left-0')
    expect(navigationStack).toContain('aria-haspopup="menu"')
  })

  it('explains the fixed wheel gestures inside canvas shortcut help', () => {
    const help = source('./CanvasShortcutHelp.tsx')
    expect(source('./CanvasAppearanceControl.tsx')).toContain('<CanvasShortcutHelp')
    expect(help).toContain("['zoom', 'Ctrl', 'wheel']")
    expect(help).toContain("['panX', 'Shift', 'wheel']")
    expect(help).toContain("['panY', null, 'wheel']")
    expect(source('../../settings/SettingsDialog.tsx')).not.toContain('CanvasGestureSection')
  })

  it('keeps Space available to focused controls and gives disabled tooltip triggers a name', () => {
    const viewportGestures = source('./useCanvasViewportGestures.ts')
    const tooltipButton = source('./CanvasNavigationTooltipButton.tsx')

    expect(viewportGestures).toContain('registerCanvasSpacePan(stage,')
    expect(tooltipButton).toContain('aria-disabled={disabled || undefined}')
    expect(tooltipButton).not.toContain('tabIndex={disabled ? 0 : undefined}')
  })

  it('defers the blank-canvas menu without swallowing native menus inside controls', () => {
    const generationCanvas = source('./GenerationCanvas.tsx')
    const contextMenu = source('./useCanvasContextNodeMenu.ts')
    const toolbar = source('./CanvasToolbar.tsx')
    const creationMenus = source('./CanvasNodeCreationMenus.tsx')
    const menuActions = source('./useCanvasNodeCreationMenus.ts')

    expect(contextMenu).toContain('isCanvasContextMenuPointer(event.button, event.ctrlKey, navigator.platform)')
    expect(contextMenu).toContain('if (!contextMenuPointer || pendingConnectionSourceId) return false')
    expect(contextMenu).toContain('return event.button === 0')
    expect(contextMenu).toContain('if (!suppressMenu && pendingMenuRef.current)')
    expect(contextMenu).toContain(
      'if (!pending && !suppressNextContextMenuRef.current && !active?.suppressContextMenu) return',
    )
    expect(contextMenu).toContain('pending.contextMenuSeen = true')
    expect(contextMenu).toContain(
      'if (activeContextPointerRef.current) activeContextPointerRef.current.contextMenuSeen = true',
    )
    expect(contextMenu).toContain('suppressMenu && !activeContextPointerRef.current?.contextMenuSeen')
    expect(contextMenu).toContain('const secondaryChord = (event.buttons & 3) === 3')
    expect(contextMenu).toContain('active.suppressContextMenu = true')
    expect(contextMenu).toContain('!active?.suppressContextMenu')
    expect(contextMenu).toContain('event.preventDefault()')
    expect(generationCanvas).toContain(
      'finishContextMenuPointerUp(event, event.button === 2 && pointer.shouldSuppressContextMenu())',
    )
    expect(generationCanvas).toContain('<CanvasNodeCreationMenus {...menuProps}')
    expect(menuActions).toContain("target?.closest('.generation-canvas-v2__context-node-menu')")
    expect(toolbar).toContain('onPointerUp={(event) =>')
    expect(toolbar).toContain('event.button === 0 || event.button === 2')
    expect(toolbar).toContain('if (event.detail === 0) onSelect()')
    expect(toolbar).toContain('onAddNode(item.kind)')
    expect(toolbar).toContain("label={t('generationCommon.canvas.upload')}")
    expect(generationCanvas).toContain('accept={contextUpload.accept}')
    expect(generationCanvas).toContain('contextUpload.open(menu)')
    expect(creationMenus).toContain('onAddNode={(kind) => onAddContextNode(kind, contextMenu)}')
    expect(creationMenus).toContain('kinds={allowedConnectionKinds}')
    expect(creationMenus).toContain("petEnabled ? t('generationCommon.scriptDocument.handoffPet') : t('generationCommon.scriptDocument.handoff')")
    expect(menuActions).toContain('availableConnectionCreateKinds(anchorNode, connectionCreateMenu.sourceSide, allEdges)')
    expect(menuActions).toContain('connectCanvasNodeToChat(connectionCreateMenu.sourceNodeId, connectionCreateMenu.sourceSide)')
    const assistantPanel = source('./CanvasAssistantPanel.tsx')
    const assistantEntry = source('./CanvasAssistantEntry.tsx')
    expect(assistantPanel).toContain('<OxlycAILabel markSize={18} wordSize={13} suffix="AI" suffixVariant="dot" />')
    expect(assistantEntry).toContain('<OxlycAILabel markSize={18} wordSize={13} suffix="AI" suffixVariant="dot" />')
    expect(assistantPanel).not.toContain('suffix="生成"')
    expect(assistantEntry).not.toContain('assistantSuffix')
    expect(assistantPanel).toContain('useNativeCanvasAttachments')
    const attachments = source('./useNativeCanvasAttachments.ts')
    expect(attachments).toContain('new File(')
    expect(attachments).toContain('addFiles([file], source)')
    expect(attachments).toContain('addReadyAttachment(queuedAttachment)')
    expect(generationCanvas).toContain('onDropOnEmpty: handleDropConnectionOnEmpty')
    expect(menuActions).toContain('startConnection(sourceNodeId, sourceSide)')
    expect(menuActions).toContain('completeNodeConnection(created.id)')
    expect(menuActions).toContain("if (kind === 'whiteboard') requestWhiteboardAutoOpen(created.id)")
    expect(menuActions).toContain('const handleDropConnectionOnEmpty = React.useCallback')
    expect(menuActions).toContain('exactPosition: true')
    expect(menuActions).toContain('select: true')
    const viewportGestures = source('./useCanvasViewportGestures.ts')
    expect(viewportGestures).toContain("target?.closest('[role=\"menu\"], [role=\"menuitem\"], [role=\"menuitemradio\"]')")
    expect(viewportGestures).toContain('if (event.button === 0 && !isCanvasMenuTarget) setContextNodeMenu(null)')
  })

  it('keeps the generation composer attached below the subject', () => {
    const composer = source('../nodes/NodeGenerationComposer.tsx')
    const placement = source('../nodes/useComposerViewportPlacement.ts')
    const expandedPrompt = source('../nodes/ExpandedNodePromptEditor.tsx')

    expect(composer).toContain("top: inline ? undefined : 'calc(100% + 14px)'")
    expect(composer).toContain('composerAttachmentSide="bottom"')
    expect(composer).toContain('h-24 min-h-24 max-h-24')
    expect(composer).toContain('<IconMaximize')
    expect(composer).toContain('<ExpandedNodePromptEditor')
    expect(composer).toContain('suggestionEnabled={!expandedPromptHost}')
    expect(source('../../assets/PromptEditor.tsx')).toContain('exitSuggestion(editor.view)')
    expect(composer).toContain('data-inline-expand')
    expect(expandedPrompt).toContain("if (event.key !== 'Escape') return")
    expect(expandedPrompt).toContain('event.target === event.currentTarget && event.button === 0')
    expect(expandedPrompt).toContain("maxWidth: '85%', maxHeight: '85%'")
    expect(expandedPrompt).toContain('mentionCandidates={mentionCandidates}')
    expect(expandedPrompt).toContain('editor.commands.insertAssetMention')
    expect(expandedPrompt).toContain('const referenceTileSize = `${5 * fontScale}rem`')
    expect(expandedPrompt).toContain('data-canvas-wheel-lock="true"')
    expect(expandedPrompt).toContain('data-canvas-pointer-lock="true"')
    expect(source('./GenerationCanvas.tsx')).toContain('canvasPointerLockIdsRef.current.add(event.pointerId)')
    expect(source('./GenerationCanvas.tsx')).toContain('canvasPointerLockIdsRef.current.delete(event.pointerId)')
    expect(expandedPrompt).toContain("'nw' | 'ne' | 'sw' | 'se'")
    expect(expandedPrompt).toContain('oxlyc.expandedPrompt.size.v2')
    expect(composer).not.toContain('flipUp')
    expect(placement).not.toContain('spaceBelow')
    expect(placement).not.toContain('setFlipUp')
  })

  it('keeps imported audio strips free of duplicate names and timeline buttons', () => {
    const audioStrip = source('../nodes/render/AudioStripNode.tsx')
    const baseNode = source('../nodes/BaseGenerationNode.tsx')

    expect(audioStrip).not.toContain('getDisplayTitle')
    expect(audioStrip).not.toContain('title={node.title}')
    expect(baseNode).not.toContain('showTimelineNotch')
  })

  it('cancels marquee when an explicit pan chord takes ownership after primary down', () => {
    const pointerInteractions = source('./useCanvasPointerInteractions.ts')

    expect(pointerInteractions).toContain('const panOwnsPointer = gestures.handlePointerMove(event)')
    expect(pointerInteractions).toContain('marquee.cancel()')
  })

  it('keeps one arbiter for blank-canvas pointers', () => {
    const pointerInteractions = source('./useCanvasPointerInteractions.ts')
    const marquee = source('./useMarqueeSelection.ts')

    expect(pointerInteractions).toContain('resolveCanvasPointerDownAction')
    expect(pointerInteractions).toContain('gestures.handleEmptyPanPointerDown(event)')
    expect(pointerInteractions).toContain('marquee.handlePointerDown(event)')
    // 「什么算画布空白」只在模型层定义一次；框选 hook 不再自带第二份守卫清单。
    expect(marquee).not.toContain('EMPTY_TARGET_GUARD')
  })

  it('keeps panning incremental so a mid-pan zoom cannot fight it', () => {
    const viewportGestures = source('./useCanvasViewportGestures.ts')

    // 绝对式基准（按下时的 offset + 指针总位移）会被任何外部改写 offset 的动作作废——
    // 平移中滚轮缩放时每帧互相抹回去 = 抖动（2026-08-08 用户报）。
    expect(viewportGestures).toContain('scheduleOffset({ x: offsetRef.current.x + deltaX, y: offsetRef.current.y + deltaY })')
    expect(viewportGestures).not.toContain('start.offsetX')
    expect(viewportGestures).not.toContain('start.offsetY')
  })

  it('keeps panning off the React store hot path', () => {
    const generationCanvas = source('./GenerationCanvas.tsx')
    const viewportGestures = source('./useCanvasViewportGestures.ts')

    expect(viewportGestures).toContain('createCanvasViewportRenderPolicy(() => stageRef.current)')
    expect(viewportGestures).toContain('renderPolicy.update(nextZoom, zoomRef.current)')
    expect(viewportGestures).toContain('renderPolicy.clear()')
    expect(source('./useCanvasViewport.ts')).toContain('useCanvasLiveViewport(seedViewport)')
    expect(generationCanvas).not.toContain('setCanvasTransform(zoom, offset)')
  })

  it('limits pan hints to bounded cards without promoting the infinite root', () => {
    const generationCanvas = source('./GenerationCanvas.tsx')
    const baseNode = source('../nodes/BaseGenerationNode.tsx')

    const documentStyles = source('../nodes/render/textDocumentNode.css')
    expect(documentStyles).toContain("[data-viewport-panning='true'] .generation-canvas-v2-node[data-text-card]")
    expect(documentStyles).not.toContain('will-change: transform')
    expect(baseNode).toContain('isTextKind && visualSize.width <= 1024 && visualSize.height <= 1024')
    expect(generationCanvas).not.toContain('will-change-transform')
    expect(baseNode).toContain("node.result && ['image', 'video', 'audio'].includes(node.result.type) && 'group-data-[viewport-panning=true]/canvas:will-change-transform'")
    expect(baseNode).not.toContain('group-data-[viewport-moving=true]/canvas:will-change-transform')
  })

  it('keeps the canvas background anchored to the pan and zoom transform', () => {
    const liveViewport = source('./useCanvasLiveViewport.ts')
    const canvasStyles = source('../styles/generationCanvas.css')

    expect(liveViewport).toContain("setProperty('--generation-canvas-background-position-x', `${view.offset.x}px`)")
    expect(liveViewport).toContain("setProperty('--generation-canvas-background-position-y', `${view.offset.y}px`)")
    expect(liveViewport).toContain("setProperty('--generation-canvas-background-grid-size', `${canvasBackgroundGridSize(view.zoom)}px`)")
    expect(canvasStyles).toContain('var(--generation-canvas-background-position-x, 0px)')
    expect(canvasStyles).toContain('var(--generation-canvas-background-position-y, 0px)')
    expect(canvasStyles).toContain('var(--generation-canvas-background-grid-size, 24px)')
  })

  it('enables selection dimming and retains hover corners after the diagnostic trial', () => {
    const generationCanvas = source('./GenerationCanvas.tsx')
    const baseNode = source('../nodes/BaseGenerationNode.tsx')
    const lightweightNode = source('./LightweightGenerationNode.tsx')
    const canvasStyles = source('../styles/generationCanvas.css')
    expect(source('./selectionDimmingTrial.ts')).toContain('DISABLE_SELECTION_DIMMING_TRIAL = false')
    expect(generationCanvas).toMatch(/const dimmed =\s*!DISABLE_SELECTION_DIMMING_TRIAL &&/)

    expect(generationCanvas).toContain('!edgeVisibility.highlightedNodeIds.has(node.id)')
    expect(generationCanvas).toContain('hoveredConnectionTargetId !== node.id')
    expect(generationCanvas).toContain('dimmed={dimmed}')
    expect(baseNode).toContain('<NodeFrame')
    expect(source('../nodes/NodeFrame.tsx')).toContain("data-selection-dimmed={dimmed ? 'true' : undefined}")
    expect(baseNode).toContain('prev.dimmed === next.dimmed')
    expect(lightweightNode).toContain("data-selection-dimmed={dimmed ? 'true' : undefined}")
    expect(lightweightNode).toContain('prev.dimmed === next.dimmed')
    expect(canvasStyles).toContain("@import './selectionFocus.css'")
    expect(source('../styles/selectionFocus.css')).toContain(".generation-canvas-v2-node[data-selection-dimmed='true']")
    expect(canvasStyles).toContain('.generation-canvas-v2-node:hover::after')
  })

  it('removes edge type labels and mode switching while keeping connection selection and disconnect', () => {
    const edgeLayer = source('./CanvasEdgeLayer.tsx')

    expect(edgeLayer).toContain('selectedNodeIds.has(edge.source) || selectedNodeIds.has(edge.target)')
    expect(edgeLayer).not.toContain('edge-tag-pill')
    expect(edgeLayer).not.toContain('onUpdateEdgeMode')
    expect(edgeLayer).not.toContain('menuitemradio')
    expect(edgeLayer).toContain('onDisconnectEdge(edge.id)')
    expect(edgeLayer).not.toContain('EDGE_TAG_DENSE_THRESHOLD')
    expect(edgeLayer).not.toContain('hoveredEdgeId')
  })

  it('hides every node overlay from one canvas-level dragging flag', () => {
    const dragResize = source('../nodes/useNodeDragResize.ts')
    const selectionDrag = source('./useCanvasSelectionDrag.ts')
    const viewportGestures = source('./useCanvasViewportGestures.ts')
    const generationCanvas = source('./GenerationCanvas.tsx')
    const composer = source('../nodes/NodeGenerationComposer.tsx')
    const floatingToolbar = source('../nodes/NodeFloatingToolbar.tsx')
    const imageStack = source('../nodes/ImageResultStack.tsx')

    // 四条拖动路径（单节点 / 选区框 / 组框 / 画布平移）升同一个画布级标志，浮层各自声明隐身——
    // 不再是「只有被拖的那张卡收起来」（2026-08-09 用户：拖 B 的时候 A 的面板也不该杵着；平移同理）。
    expect(dragResize).toContain('setCanvasDragging(event.currentTarget, true)')
    expect(selectionDrag).toContain('setCanvasDragging(drag.origin, true)')
    expect(viewportGestures).toContain('setCanvasDragging(stageRef.current, true)')
    expect(generationCanvas).toContain("'group/canvas'")
    for (const overlay of [composer, floatingToolbar, imageStack]) {
      expect(overlay).toContain('group-data-[dragging=true]/canvas:invisible')
    }
    // 平移那条必须在**跨过阈值之后**才升：按下就升 = 点一下空白也白写两次属性（08-08 的坑）。
    expect(viewportGestures).toMatch(/start\.moved = true[\s\S]{0,220}setCanvasDragging\(stageRef\.current, true\)/)
    // 旧的按节点作用域已删干净（P1：不留并行版）
    expect(composer).not.toContain('/node:invisible')
    expect(dragResize).not.toContain('setDragging(')
  })

  it('keeps the selected-node toolbar above the node title', () => {
    const floatingToolbar = source('../nodes/NodeFloatingToolbar.tsx')
    const nodeTitle = source('../nodes/CanvasNodeTitle.tsx')

    expect(nodeTitle).toContain('bottom-[calc(100%+6px)]')
    expect(nodeTitle).toContain('min-h-6')
    expect(floatingToolbar).toContain('const NODE_TITLE_STACK_PX = 6 + 24')
    expect(floatingToolbar).toContain('TOOLBAR_TITLE_GAP_SCREEN_PX / safeCanvasZoom')
    expect(floatingToolbar).toContain('bottom: `calc(100% + ${toolbarBottomOffset}px)`')
    expect(floatingToolbar).not.toContain('bottom-[calc(100%+16px)]')
  })

  it('keeps node movement out of the store hot path until pointer release', () => {
    const dragResize = source('../nodes/useNodeDragResize.ts')
    const pointerMove = dragResize.slice(
      dragResize.indexOf('const handlePointerMove'),
      dragResize.indexOf('const handlePointerUp'),
    )
    const pointerUp = dragResize.slice(
      dragResize.indexOf('const handlePointerUp'),
      dragResize.indexOf('const handleResizePointerDown'),
    )

    expect(pointerMove).toContain('scheduleDragPreview({ x: deltaX, y: deltaY })')
    expect(pointerMove).not.toContain('moveNode(')
    expect(pointerMove).not.toContain('moveSelectedNodes(')
    expect(pointerUp).toContain('moveNode(')
    expect(pointerUp).toContain('moveSelectedNodes(')
  })

  it('keeps selection and group movement out of the store hot path until pointer release', () => {
    const selectionDrag = source('./useCanvasSelectionDrag.ts')
    const pointerMove = selectionDrag.slice(
      selectionDrag.indexOf('const handleMove'),
      selectionDrag.indexOf('const handleUp'),
    )
    const pointerUp = selectionDrag.slice(
      selectionDrag.indexOf('const handleUp'),
      selectionDrag.indexOf("window.addEventListener('pointermove'"),
    )

    expect(pointerMove).toContain('scheduleDragPreview(')
    expect(pointerMove).not.toContain('moveGroupNodes(')
    expect(pointerMove).not.toContain('moveSelectedNodes(')
    expect(pointerUp).toContain('moveGroupNodes(')
    expect(pointerUp).toContain('moveSelectedNodes(')
  })

  it('keeps Markdown nodes draggable on canvas and editable only when expanded', () => {
    const textDocument = source('../nodes/render/TextDocumentNode.tsx')
    const dragResize = source('../nodes/useNodeDragResize.ts')

    expect(textDocument).toContain('editable: expanded')
    expect(textDocument).toContain('window.requestAnimationFrame(() => editor.commands.focus())')
    expect(textDocument).toContain("data-markdown-document-surface={isExpanded ? 'editor' : 'preview'}")
    expect(textDocument).toContain("t('generationCommon.textDocument.doubleClickToEdit')")
    expect(textDocument).toContain('onDoubleClickCapture={isExpanded ? handleExpandedDoubleClick : handleDocumentDoubleClick}')
    expect(textDocument).toContain("className={isExpanded ? undefined : 'pointer-events-none'}")
    expect(dragResize).toContain("[contenteditable=\"true\"]")
    expect(dragResize).not.toContain("[contenteditable=\"true\"], .ProseMirror")
  })

  it('routes every icon-only navigation action through a styled tooltip component', () => {
    const navigationStack = source('./CanvasNavigationStack.tsx')
    const tooltipButtons = navigationStack.match(/<CanvasNavigationTooltipButton/g) ?? []

    expect(tooltipButtons).toHaveLength(5)
    expect(navigationStack.indexOf('<CanvasStarfieldControl')).toBeLessThan(
      navigationStack.indexOf('<CanvasAppearanceControl'),
    )
    expect(navigationStack).toContain('<CanvasAppearanceControl')
    expect(navigationStack).not.toContain('title=')
  })

})
