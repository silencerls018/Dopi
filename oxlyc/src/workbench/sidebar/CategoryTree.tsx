import React from 'react'
import { createPortal, flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { BUILTIN_CATEGORIES, getBuiltinCategoryById, isBuiltinCategoryId, type ProjectCategory } from '../project/projectCategories'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { showUndoToast } from '../../utils/showUndoToast'
import { useWorkbenchStore } from '../workbenchStore'
import { confirmDialog, promptDialog } from '../../design'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { renameCanvasNode } from '../generationCanvas/nodes/renameCanvasNode'
import { NodeCopyMenuItems } from '../generationCanvas/components/NodeCopyMenuItems'
import { resolveNodeVisualTagMenuTargetIds } from '../generationCanvas/nodes/nodeVisualTagMenuTargets'
import { useCommittedProposal } from '../generationCanvas/agent/proposalUndo'
import CategoryItem from './CategoryItem'
import GroupItem from './GroupItem'
import NodeItem from './NodeItem'

type Props = {
  categories?: ProjectCategory[]
  /** 外壳「+」按钮按下的递增信号：每 +1 新建一个顶层分类并进入行内改名。 */
  createCategoryNonce?: number
  /** Floating canvas navigation needs viewport-positioned menus outside its transform. */
  portalMenus?: boolean
  onShowNodeCanvas?: (categoryId: string) => void
}

type SidebarMenuState =
  | { type: 'category'; categoryId: string; x: number; y: number }
  | { type: 'node'; nodeId: string; targetNodeIds: string[]; x: number; y: number }
  | { type: 'group'; groupId: string; x: number; y: number }

type SidebarMenuPayload =
  | { type: 'category'; categoryId: string }
  | { type: 'node'; nodeId: string }
  | { type: 'group'; groupId: string }

const DEFAULT_GROUP_COLOR = '#d8c3a5'

/**
 * 分类导航的完整内容（分类 → 节点/子组、右键菜单、跨分类拖拽、点节点定位画布）。
 * 不含 aside/折叠/标题外壳——外壳由承载它的 Tab 面板（ProjectExplorerSidebar）提供。
 * 仅在面板展开 + 「分类」tab 激活时挂载，故始终按展开态渲染。
 */
export default function CategoryTree({ categories, createCategoryNonce = 0, portalMenus = false, onShowNodeCanvas }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const activeCategoryId = useWorkbenchStore((s) => s.activeCategoryId)
  const setActiveCategoryId = useWorkbenchStore((s) => s.setActiveCategoryId)
  const addCategory = useWorkbenchStore((s) => s.addCategory)
  const renameCategory = useWorkbenchStore((s) => s.renameCategory)
  const deleteCategory = useWorkbenchStore((s) => s.deleteCategory)
  const nodes = useGenerationCanvasStore((s) => s.nodes)
  const groups = useGenerationCanvasStore((s) => s.groups)
  const selectedNodeIds = useGenerationCanvasStore((s) => s.selectedNodeIds)
  const hasClipboard = useGenerationCanvasStore((s) => s.hasClipboard)
  const selectNode = useGenerationCanvasStore((s) => s.selectNode)
  const duplicateNodeForRegeneration = useGenerationCanvasStore((s) => s.duplicateNodeForRegeneration)
  const copyNodeToCategory = useGenerationCanvasStore((s) => s.copyNodeToCategory)
  const deleteNode = useGenerationCanvasStore((s) => s.deleteNode)
  const createGroup = useGenerationCanvasStore((s) => s.createGroup)
  const renameGroup = useGenerationCanvasStore((s) => s.renameGroup)
  const setGroupColor = useGenerationCanvasStore((s) => s.setGroupColor)
  const ungroup = useGenerationCanvasStore((s) => s.ungroup)
  const deleteGroup = useGenerationCanvasStore((s) => s.deleteGroup)
  const moveNodeToGroup = useGenerationCanvasStore((s) => s.moveNodeToGroup)
  const removeNodeFromGroup = useGenerationCanvasStore((s) => s.removeNodeFromGroup)
  const reorderGroup = useGenerationCanvasStore((s) => s.reorderGroup)
  // 进入「分组」面板时所有分类默认折叠；仅由用户操作或明确的产物落点事件展开。
  const [expandedCategoryIds, setExpandedCategoryIds] = React.useState<Set<string>>(() => new Set())
  const [menu, setMenu] = React.useState<SidebarMenuState | null>(null)
  const menuRef = React.useRef<HTMLDivElement>(null)
  const [editingGroupId, setEditingGroupId] = React.useState<string | null>(null)
  const [editingCategoryId, setEditingCategoryId] = React.useState<string | null>(null)

  const visible = React.useMemo(() => {
    const list = (categories && categories.length ? categories : BUILTIN_CATEGORIES)
      .filter((c) => !c.isHidden)
      .map((category) => category.isBuiltin
        ? { ...category, name: t(`libraries.sidebar.builtinCategory.${category.id}` as 'libraries.sidebar.builtinCategory.shots') }
        : category)
      .slice()
      .sort((a, b) => a.order - b.order)
    return list
  }, [categories, t])

  // 落点回报(审计 A1):AI 提议 commit 后,把刚收到节点的分类自动展开——
  // 跨分类产物(定妆卡等)不再静默归档进默认折叠的面板。
  const committedProposal = useCommittedProposal()
  React.useEffect(() => {
    const received = committedProposal?.categoryCounts
    if (!received?.length) return
    setExpandedCategoryIds((current) => {
      const missing = received.filter((item) => item.count > 0 && !current.has(item.categoryId))
      if (!missing.length) return current
      const next = new Set(current)
      for (const item of missing) next.add(item.categoryId)
      return next
    })
  }, [committedProposal])

  React.useEffect(() => {
    if (!menu) return undefined
    const close = () => setMenu(null)
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('click', close)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [menu])

  React.useLayoutEffect(() => {
    const element = menuRef.current
    if (!menu || !element) return
    const { width, height } = element.getBoundingClientRect()
    element.style.left = Math.max(8, Math.min(menu.x, window.innerWidth - width - 8)) + 'px'
    element.style.top = Math.max(8, Math.min(menu.y, window.innerHeight - height - 8)) + 'px'
  }, [menu, hasClipboard])

  const openMenu = React.useCallback((event: React.MouseEvent<HTMLElement>, nextMenu: SidebarMenuPayload) => {
    event.preventDefault()
    event.stopPropagation()
    const point = { x: event.clientX, y: event.clientY }
    if (nextMenu.type === 'node') {
      const { nodes, selectedNodeIds } = useGenerationCanvasStore.getState()
      const targetNodeIds = resolveNodeVisualTagMenuTargetIds({ nodeId: nextMenu.nodeId, nodes, selectedNodeIds })
      setMenu({ ...nextMenu, ...point, targetNodeIds })
    } else setMenu({ ...nextMenu, ...point })
  }, [])

  const closeMenu = React.useCallback(() => setMenu(null), [])

  const nodesByCategory = React.useMemo(() => {
    const map = new Map<string, typeof nodes>()
    for (const node of nodes) {
      const id = node.categoryId || 'shots'
      const list = map.get(id)
      if (list) list.push(node)
      else map.set(id, [node])
    }
    return map
  }, [nodes])

  const nodeById = React.useMemo(() => {
    const map = new Map<string, (typeof nodes)[number]>()
    for (const node of nodes) map.set(node.id, node)
    return map
  }, [nodes])

  const groupsByCategory = React.useMemo(() => {
    const map = new Map<string, typeof groups>()
    for (const group of groups) {
      const list = map.get(group.categoryId)
      if (list) list.push(group)
      else map.set(group.categoryId, [group])
    }
    return map
  }, [groups])

  const counts = React.useMemo(() => {
    const map = new Map<string, number>()
    for (const [categoryId, list] of nodesByCategory) {
      map.set(categoryId, list.length)
    }
    return map
  }, [nodesByCategory])

  const toggleCategory = React.useCallback((categoryId: string) => {
    setExpandedCategoryIds((current) => {
      const next = new Set(current)
      if (next.has(categoryId)) next.delete(categoryId)
      else next.add(categoryId)
      return next
    })
  }, [])

  const handleActivateCategory = React.useCallback((categoryId: string) => {
    setActiveCategoryId(categoryId)
    setExpandedCategoryIds((current) => {
      if (current.has(categoryId)) return current
      const next = new Set(current)
      next.add(categoryId)
      return next
    })
  }, [setActiveCategoryId])

  // 整行单击即收放——与「文件」tab 的文件夹 / 子组完全一致（点哪都收放，无两段式）。
  // 「激活」只作为展开时的副作用（展开 = 我要在这个分类里干活 → 画布跟随聚焦）；
  // 收起不改聚焦，避免关一个分类却把画布跳过去的意外。
  const handleCategoryRowClick = React.useCallback((categoryId: string) => {
    const willExpand = !expandedCategoryIds.has(categoryId)
    toggleCategory(categoryId)
    if (willExpand) setActiveCategoryId(categoryId)
  }, [expandedCategoryIds, setActiveCategoryId, toggleCategory])

  const handleSelectNode = React.useCallback((nodeId: string) => {
    selectNode(nodeId)
    // v0.7.3 fix: 派发 focus 事件，让 canvas 切换到目标分类 + pan/zoom 到该节点
    // 这跟"独立副本定位源节点"用的是同一个机制（GenerationCanvas 监听 oxlyc-focus-generation-node）
    window.dispatchEvent(new CustomEvent('oxlyc-focus-generation-node', { detail: { nodeId } }))
  }, [selectNode])

  const handleDropNodeOnCategory = React.useCallback((nodeId: string, categoryId: string) => {
    const node = nodeById.get(nodeId)
    if (!node) return
    if (node.categoryId === categoryId) {
      removeNodeFromGroup(nodeId)
      return
    }
    // E.2C-26: 跨分类拖拽 → 创建独立副本 + 5 秒可撤销 toast
    const copied = copyNodeToCategory(nodeId, categoryId)
    if (copied) {
      const builtin = getBuiltinCategoryById(categoryId)
      const targetName = builtin ? t(`libraries.sidebar.builtinCategory.${categoryId}` as 'libraries.sidebar.builtinCategory.shots') : categoryId
      showUndoToast({
        message: t('libraries.sidebar.copiedTo', { target: targetName }),
        onUndo: () => deleteNode(copied.id),
      })
    }
  }, [copyNodeToCategory, deleteNode, nodeById, removeNodeFromGroup, t])

  const handleDropNodeOnGroup = React.useCallback((nodeId: string, groupId: string) => {
    const node = nodeById.get(nodeId)
    const group = groups.find((candidate) => candidate.id === groupId)
    if (!node || !group) return
    if (node.categoryId === group.categoryId) {
      moveNodeToGroup(nodeId, groupId)
      return
    }
    // E.2C-26: 跨分类拖到子组 → 创建独立副本 + 加入组 + 5 秒可撤销 toast
    const copied = copyNodeToCategory(nodeId, group.categoryId)
    if (copied) {
      moveNodeToGroup(copied.id, groupId)
      const builtin = getBuiltinCategoryById(group.categoryId)
      const targetName = builtin ? t(`libraries.sidebar.builtinCategory.${group.categoryId}` as 'libraries.sidebar.builtinCategory.shots') : group.categoryId
      showUndoToast({
        message: t('libraries.sidebar.copiedToGroup', { target: targetName, group: group.name }),
        onUndo: () => deleteNode(copied.id),
      })
    }
  }, [copyNodeToCategory, deleteNode, groups, moveNodeToGroup, nodeById, t])

  const handleCreateGroup = React.useCallback((categoryId: string) => {
    const created = createGroup(categoryId)
    if (created) {
      handleActivateCategory(categoryId)
      setExpandedCategoryIds((current) => new Set(current).add(categoryId))
      setEditingGroupId(created.id) // 新建即进入行内改名，免去额外弹窗
    }
    closeMenu()
  }, [closeMenu, createGroup, handleActivateCategory])

  const handleCommitGroupName = React.useCallback((groupId: string, name: string) => {
    const trimmed = name.trim()
    if (trimmed) renameGroup(groupId, trimmed)
    setEditingGroupId(null)
  }, [renameGroup])

  const handleCancelGroupEdit = React.useCallback(() => setEditingGroupId(null), [])

  // 外壳「+」按钮：每次 nonce 自增就新建一个顶层分类并进入行内改名
  // （含从「文件」tab 切回后 CategoryTree 首次挂载的情形）。
  const handleCreateCategory = React.useCallback(() => {
    const created = addCategory()
    if (!created) return
    setActiveCategoryId(created.id)
    setExpandedCategoryIds((current) => new Set(current).add(created.id))
    setEditingCategoryId(created.id)
  }, [addCategory, setActiveCategoryId])

  const lastCreateNonce = React.useRef(0)
  React.useEffect(() => {
    if (createCategoryNonce === lastCreateNonce.current) return
    lastCreateNonce.current = createCategoryNonce
    if (createCategoryNonce > 0) handleCreateCategory()
  }, [createCategoryNonce, handleCreateCategory])

  const handleCommitCategoryName = React.useCallback((categoryId: string, name: string) => {
    const trimmed = name.trim()
    if (trimmed) renameCategory(categoryId, trimmed)
    setEditingCategoryId(null)
  }, [renameCategory])

  const handleCancelCategoryEdit = React.useCallback(() => setEditingCategoryId(null), [])

  const handleRenameCategory = React.useCallback((categoryId: string) => {
    setEditingCategoryId(categoryId)
    closeMenu()
  }, [closeMenu])

  const handleDeleteCategory = React.useCallback(async (categoryId: string) => {
    const category = (categories || BUILTIN_CATEGORIES).find((c) => c.id === categoryId)
    if (!category || category.isBuiltin || isBuiltinCategoryId(categoryId)) return
    const identity = useProjectCanvasStore.getState()
    const label = category?.name || categoryId
    closeMenu()
    const confirmed = await confirmDialog({
      title: t('libraries.sidebar.deleteCategoryTitle'),
      message: t('libraries.sidebar.deleteCategoryMessage', { name: label }),
      confirmLabel: t('common.delete'),
      danger: true,
    })
    const current = useProjectCanvasStore.getState()
    if (confirmed && current.projectId === identity.projectId && current.activeCanvasId === identity.activeCanvasId) deleteCategory(categoryId)
  }, [categories, closeMenu, deleteCategory, t])

  const pasteIntoCategory = (categoryId: string) => {
    if (!visible.some(category => category.id === categoryId)) { closeMenu(); return }
    // Let the destination canvas restore its own zoom and viewport before placing the batch.
    flushSync(() => { closeMenu(); handleActivateCategory(categoryId) })
    onShowNodeCanvas?.(categoryId)
    useGenerationCanvasStore.getState().pasteNodes(undefined, categoryId)
  }

  const handleRenameNode = React.useCallback(async (nodeId: string) => {
    const node = nodeById.get(nodeId)
    if (!node) return
    const { projectId, activeCanvasId } = useProjectCanvasStore.getState()
    closeMenu()
    const title = await promptDialog({ title: t('libraries.sidebar.nodeName'), initialValue: node.title || node.id })
    const current = useProjectCanvasStore.getState()
    if (title?.trim() && title !== (node.title || node.id) && current.projectId === projectId && current.activeCanvasId === activeCanvasId) {
      renameCanvasNode(nodeId, title.trim())
    }
  }, [closeMenu, nodeById, t])

  const handleRegenerateDerivedNode = React.useCallback((nodeId: string) => {
    duplicateNodeForRegeneration(nodeId)
    closeMenu()
  }, [closeMenu, duplicateNodeForRegeneration])

  const handleDeleteNode = React.useCallback(async (nodeId: string) => {
    const node = nodeById.get(nodeId)
    const label = node?.title || nodeId
    closeMenu()
    const confirmed = await confirmDialog({
      title: t('libraries.sidebar.deleteNodeTitle'),
      message: t('libraries.sidebar.deleteNodeMessage', { name: label }),
      confirmLabel: t('common.delete'),
      danger: true,
    })
    if (confirmed) deleteNode(nodeId)
  }, [closeMenu, deleteNode, nodeById, t])

  const handleRenameGroup = React.useCallback((groupId: string) => {
    setEditingGroupId(groupId) // 与新建走同一行内改名，不再弹 window.prompt
    closeMenu()
  }, [closeMenu])

  const handleSetGroupColor = React.useCallback(async (groupId: string) => {
    const group = groups.find((candidate) => candidate.id === groupId)
    if (!group) return
    closeMenu()
    const color = await promptDialog({ title: t('libraries.sidebar.groupColor'), message: t('libraries.sidebar.groupColorMessage'), initialValue: group.color || DEFAULT_GROUP_COLOR })
    if (color !== null) setGroupColor(groupId, color)
  }, [closeMenu, groups, setGroupColor, t])

  const handleUngroup = React.useCallback((groupId: string) => {
    ungroup(groupId)
    closeMenu()
  }, [closeMenu, ungroup])

  const handleDeleteGroup = React.useCallback(async (groupId: string) => {
    const group = groups.find((candidate) => candidate.id === groupId)
    if (!group) return
    closeMenu()
    const confirmed = await confirmDialog({
      title: t('libraries.sidebar.deleteGroupTitle'),
      message: t('libraries.sidebar.deleteGroupMessage', { name: group.name, count: group.nodeIds.length }),
      confirmLabel: t('common.delete'),
      danger: true,
    })
    if (confirmed) deleteGroup(groupId, true)
  }, [closeMenu, deleteGroup, groups, t])

  const renderContextMenu = () => {
    if (!menu) return null
    const buttonClass = 'w-full px-2.5 py-1 text-left text-caption text-oxlyc-ink-80 hover:bg-oxlyc-ink-05'
    const dangerClass = 'w-full px-2.5 py-1 text-left text-caption text-workbench-danger hover:bg-workbench-danger-soft'
    return (
      <div
        ref={menuRef}
        role="menu"
        data-category-context-menu="true"
        className="fixed z-50 min-w-[120px] max-h-[calc(100vh-16px)] overflow-y-auto rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper py-1 shadow-workbench-pop"
        style={{ left: menu.x, top: menu.y }}
        onClick={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.preventDefault()}
      >
        {menu.type === 'category' ? (() => {
          const category = (categories || BUILTIN_CATEGORIES).find((c) => c.id === menu.categoryId)
          const isCustom = category ? !category.isBuiltin : false
          return (
            <>
              {hasClipboard && <button type="button" role="menuitem" className={buttonClass}
                onClick={() => pasteIntoCategory(menu.categoryId)}>{t('generationCommon.nodeTag.paste')}</button>}
              <button type="button" role="menuitem" className={buttonClass} onClick={() => handleCreateGroup(menu.categoryId)}>{t('libraries.sidebar.createGroup')}</button>
              {isCustom ? (
                <>
                  <button type="button" role="menuitem" className={buttonClass} onClick={() => handleRenameCategory(menu.categoryId)}>{t('libraries.sidebar.rename')}</button>
                  <div className="my-0.5 h-px bg-oxlyc-line" />
                  <button type="button" role="menuitem" className={dangerClass} onClick={() => handleDeleteCategory(menu.categoryId)}>{t('libraries.sidebar.deleteCategory')}</button>
                </>
              ) : null}
            </>
          )
        })() : null}
        {menu.type === 'node' ? (
          <>
            <NodeCopyMenuItems compact nodeIds={menu.targetNodeIds} onClose={closeMenu} />
            <button type="button" role="menuitem" className={buttonClass} onClick={() => handleRenameNode(menu.nodeId)}>{t('libraries.sidebar.rename')}</button>
            <button type="button" role="menuitem" className={buttonClass} onClick={() => handleRegenerateDerivedNode(menu.nodeId)}>{t('libraries.sidebar.regenerateDerived')}</button>
            <div className="my-0.5 h-px bg-oxlyc-line" />
            <button type="button" role="menuitem" className={dangerClass} onClick={() => handleDeleteNode(menu.nodeId)}>{t('common.delete')}</button>
          </>
        ) : null}
        {menu.type === 'group' ? (
          <>
            <button type="button" role="menuitem" className={buttonClass} onClick={() => handleRenameGroup(menu.groupId)}>{t('libraries.sidebar.rename')}</button>
            <button type="button" role="menuitem" className={buttonClass} onClick={() => handleSetGroupColor(menu.groupId)}>{t('libraries.sidebar.changeColor')}</button>
            <button type="button" role="menuitem" className={buttonClass} onClick={() => handleUngroup(menu.groupId)}>{t('libraries.sidebar.ungroup')}</button>
            <div className="my-0.5 h-px bg-oxlyc-line" />
            <button type="button" role="menuitem" className={dangerClass} onClick={() => handleDeleteGroup(menu.groupId)}>{t('libraries.sidebar.deleteWithNodes')}</button>
          </>
        ) : null}
      </div>
    )
  }

  return (
    <>
      <nav className="flex-1 overflow-y-auto px-2 py-2 flex flex-col gap-1">
        {visible.map((cat) => {
          const categoryNodes = nodesByCategory.get(cat.id) || []
          const categoryGroups = groupsByCategory.get(cat.id) || []
          const groupedNodeIds = new Set(categoryGroups.flatMap((group) => group.nodeIds))
          const looseNodes = categoryNodes.filter((node) => !groupedNodeIds.has(node.id))
          const expanded = expandedCategoryIds.has(cat.id)
          return (
            <div key={cat.id} className="flex flex-col gap-1">
              <CategoryItem
                category={cat}
                count={counts.get(cat.id) || 0}
                active={activeCategoryId === cat.id}
                collapsed={false}
                expanded={expanded}
                editing={editingCategoryId === cat.id}
                onCommitName={(name) => handleCommitCategoryName(cat.id, name)}
                onCancelEdit={handleCancelCategoryEdit}
                onActivate={() => handleCategoryRowClick(cat.id)}
                onDelete={() => void handleDeleteCategory(cat.id)}
                onDropNode={(nodeId) => handleDropNodeOnCategory(nodeId, cat.id)}
                onContextMenu={(event) => openMenu(event, { type: 'category', categoryId: cat.id })}
              />
              {expanded ? (
                <div className="ml-5 flex flex-col gap-1 border-l border-oxlyc-line/70 pl-2">
                  {looseNodes.map((node) => (
                    <NodeItem
                      key={node.id}
                      node={node}
                      active={selectedNodeIds.includes(node.id)}
                      onSelect={handleSelectNode}
                      onContextMenu={(event, nodeId) => openMenu(event, { type: 'node', nodeId })}
                    />
                  ))}
                  {categoryGroups.map((group) => {
                    const memberNodes = group.nodeIds.flatMap((nodeId) => {
                      const node = nodeById.get(nodeId)
                      return node && node.categoryId === group.categoryId ? [node] : []
                    })
                    return (
                      <GroupItem
                        key={group.id}
                        group={group}
                        nodes={memberNodes}
                        selectedNodeIds={selectedNodeIds}
                        editing={editingGroupId === group.id}
                        onCommitName={handleCommitGroupName}
                        onCancelEdit={handleCancelGroupEdit}
                        onSelectNode={handleSelectNode}
                        onDropNode={handleDropNodeOnGroup}
                        onDropGroup={(activeGroupId, overGroupId) => reorderGroup(cat.id, activeGroupId, overGroupId)}
                        onContextMenu={(event, groupId) => openMenu(event, { type: 'group', groupId })}
                        onNodeContextMenu={(event, nodeId) => openMenu(event, { type: 'node', nodeId })}
                      />
                    )
                  })}
                  {!looseNodes.length && !categoryGroups.length ? (
                    <div className="px-2 py-1.5 text-micro text-oxlyc-ink-30">{t('libraries.sidebar.noNodes')}</div>
                  ) : null}
                </div>
              ) : null}
            </div>
          )
        })}
      </nav>
      {portalMenus && menu ? createPortal(renderContextMenu(), document.body) : renderContextMenu()}
    </>
  )
}
