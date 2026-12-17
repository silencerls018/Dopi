import { IconArrowUpRight, IconCheck, IconCornerDownLeft } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { useWorkbenchStore } from '../../workbenchStore'
import { moveCategoryNodes } from '../components/categoryMoveFeedback'
import { NODE_VISUAL_TAG_COLORS, NODE_VISUAL_TAG_TARGET_CATEGORY, NODE_VISUAL_TAGS } from './nodeVisualTag'
import './categoryMoveMenu.css'

type Props = {
  nodeIds: string[]
  source: HTMLElement
  sourceCategory: string
  hasTag: boolean
  onClose: () => void
}

// Mounted only while the menu is open. A tag on a legacy copy does not indicate
// its current location, so always put the check beside the actual category.
export function CategoryMoveMenu({ nodeIds, source, sourceCategory, hasTag, onClose }: Props) {
  const { t } = useTranslation()
  const categories = useWorkbenchStore(state => state.categories)
  const destinations = categories.filter(item => !item.isHidden && item.id !== 'shots' && item.id !== 'audio')
  const inShots = sourceCategory === 'shots'
  const choose = (id: string, label: string) => {
    moveCategoryNodes({ nodeIds, source, sourceCategory, id, label })
    onClose()
  }
  return <div className="category-move-options" role="group" aria-label={t('generationCommon.nodeTag.move')}>
    <div className="category-move-label">
      {t('generationCommon.nodeTag.move')}
      {nodeIds.length > 1 && <span>{nodeIds.length}</span>}
    </div>
    <div className="category-move-list">
      {destinations.map(category => {
        const label = category.isBuiltin
          ? t(`libraries.sidebar.builtinCategory.${category.id}` as 'libraries.sidebar.builtinCategory.cast') : category.name
        const tag = NODE_VISUAL_TAGS.find(key => NODE_VISUAL_TAG_TARGET_CATEGORY[key] === category.id)
        const selected = sourceCategory === category.id
        return <button key={category.id} type="button" role="menuitemradio" aria-checked={selected} disabled={selected}
          data-move-category={category.id} onClick={() => choose(category.id, label)}>
          <span className="category-move-dot" style={{ color: tag ? NODE_VISUAL_TAG_COLORS[tag] : category.color || 'var(--oxlyc-accent)' }} />
          <span className="truncate" title={label}>{label}</span>
          {selected ? <IconCheck size={15} aria-hidden /> : <IconArrowUpRight className="category-move-arrow" size={15} aria-hidden />}
        </button>
      })}
    </div>
    {(!inShots || hasTag) && <button type="button" role="menuitem" data-move-category="shots"
      onClick={() => choose('shots', t('libraries.sidebar.builtinCategory.shots'))}>
      <IconCornerDownLeft size={16} aria-hidden />
      {inShots ? t('generationCommon.nodeTag.clear') : t(hasTag ? 'generationCommon.nodeTag.moveBack' : 'generationCommon.nodeTag.returnToShots')}
    </button>}
  </div>
}
