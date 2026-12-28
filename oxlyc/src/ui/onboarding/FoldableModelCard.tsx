/**
 * 折叠摘要卡外壳（模型接入面板方案 A）。
 *
 * 一套折叠语言，预置供应商卡 / 「其他模型」卡共用（P1 单一来源，P4 通用）：
 * 默认折成一行（logo + 名/副标题 + 状态胶囊 + chevron），点 header 就地展开 body。
 * 样张：docs/design/mockups/onboarding-panel-A.html；规范：docs/archive/plan/2026-06-07-onboarding-panel-redesign.md §5.1
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronDown } from '@tabler/icons-react'
import { cn } from '../../utils/cn'

import { ModelCardPresentation } from './modelCardPresentation'

type FoldableModelCardProps = {
  /** logo 内容：字形（如 'A'）、Tabler 图标或 <img> brand logo。 */
  glyph: React.ReactNode
  /** logo 色调：ink=深底白字 / soft=浅底灰字 / logo=白底带边框留白（承载图片 logo）。 */
  glyphTone?: 'ink' | 'soft' | 'logo'
  name: string
  subtitle: string
  status: 'ok' | 'todo'
  /** 状态胶囊文案；缺省按 status：ok→已连通 / todo→待接入。 */
  statusLabel?: string
  /** 名字右侧的软标（如「新手推荐」）；不传则不显。 */
  badge?: React.ReactNode
  /** header 最右侧动作槽（如删除图标）。独立于展开 toggle——渲染成 toggle button 的兄弟节点，
   *  避免 button 套 button（HTML/无障碍非法）；不传则不显，不影响其它卡。 */
  headerAction?: React.ReactNode
  defaultExpanded?: boolean
  children: React.ReactNode
}

export function FoldableModelCard({
  glyph,
  glyphTone = 'ink',
  name,
  subtitle,
  status,
  statusLabel,
  badge,
  headerAction,
  defaultExpanded = false,
  children,
}: FoldableModelCardProps): React.JSX.Element {
  const { t } = useTranslation()
  const [expanded, setExpanded] = React.useState(defaultExpanded)
  const bodyId = React.useId()
  const detail = React.useContext(ModelCardPresentation) === 'detail'
  const Header = detail ? 'div' : 'button'

  return (
    <div className={cn('border border-oxlyc-line rounded-oxlyc bg-oxlyc-paper overflow-hidden', detail && 'model-service-detail-card')}>
      {/* header 行：展开 toggle（flex-1 button）+ 可选动作槽（兄弟节点，非嵌套）。 */}
      <div className={cn('flex items-center', expanded && 'bg-oxlyc-ink-05')}>
      <Header
        type={detail ? undefined : 'button'}
        aria-expanded={detail ? undefined : expanded}
        aria-controls={detail ? undefined : bodyId}
        onClick={detail ? undefined : () => setExpanded((v) => !v)}
        className={cn(
          'flex items-center gap-3 p-3 flex-1 min-w-0 text-left',
          'hover:bg-oxlyc-ink-05',
        )}
      >
        <span
          className={cn(
            'w-7 h-7 rounded-oxlyc-sm grid place-items-center shrink-0 overflow-hidden text-body-sm font-semibold',
            glyphTone === 'logo' && 'bg-oxlyc-paper border border-oxlyc-line p-0.5',
            glyphTone === 'soft' && 'bg-oxlyc-ink-05 text-oxlyc-ink-60',
            glyphTone === 'ink' && 'bg-oxlyc-ink text-oxlyc-paper',
          )}
          aria-hidden
        >
          {glyph}
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-body-sm font-semibold text-oxlyc-ink truncate">{name}</span>
          <span className="block text-caption text-oxlyc-ink-40 truncate">{subtitle}</span>
        </span>
        {badge ? <span className="shrink-0">{badge}</span> : null}
        <span
          className="inline-flex items-center gap-1.5 px-2 py-[3px] rounded-full bg-oxlyc-ink-10 text-micro font-semibold text-oxlyc-ink-60 shrink-0"
        >
          <span className={cn('w-1.5 h-1.5 rounded-full', status === 'ok' ? 'bg-workbench-success' : 'bg-oxlyc-ink-30')} />
          {statusLabel ?? (status === 'ok' ? t('onboardingProviders.modelControls.connected') : t('onboardingProviders.modelControls.pending'))}
        </span>
        {!detail ? <IconChevronDown
          size={16}
          stroke={1.8}
          className={cn('shrink-0 text-oxlyc-ink-40 transition-transform duration-150', expanded && 'rotate-180')}
        /> : null}
      </Header>
      {headerAction ? <div className="flex items-center shrink-0 pl-0.5 pr-2">{headerAction}</div> : null}
      </div>
      {detail || expanded ? (
        <div id={bodyId} className="border-t border-oxlyc-line-soft p-3 flex flex-col gap-3">
          {children}
        </div>
      ) : null}
    </div>
  )
}
