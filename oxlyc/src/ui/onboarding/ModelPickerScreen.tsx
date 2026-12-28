/**
 * 模型勾选第二屏（OnboardingWizard 的换屏，非新弹窗）。
 *
 * 为什么：中转 `/v1/models` 常拉到上百个模型，旧流程全量灌库（opt-out，再逐个删）——污染所有
 * 模型下拉。这里改成 opt-in：拉到的池按 文本/图片/视频/配音 分组列清单，用户**默认不勾**、勾谁接谁
 * （用户拍板 2026-06-29 方案 A）。分组复用单一真相源 groupModelsByKind（Issue #23 防白屏不变量）。
 *
 * 无 wizard state：选择态本地持有，确认时回吐给宿主（R9 分层，宿主只管落库）。端点没列出模型时
 * （candidates 为空）靠底部「手填 id」补充，保留手动录入逃生口（P1 不丢能力）。
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { Stack, Group, Text } from '@mantine/core'
import { IconArrowLeft, IconRefresh, IconMessage, IconPhoto, IconVideo, IconMicrophone, IconPlus, IconCheck } from '@tabler/icons-react'
import { DesignButton, DesignCheckbox, DesignSearchInput, DesignTextInput } from '../../design'
import { groupModelsByKind, isRetiredModelKind } from './modelChipGrouping'
import { cn } from '../../utils/cn'
import { ModelCategory } from './ModelCategory'
import { ModelSelectionButton } from './ModelSelectionButton'

export type PickerModel = { id: string; kind: string }

const KIND_ICON: Record<string, typeof IconMessage> = {
  text: IconMessage,
  image: IconPhoto,
  video: IconVideo,
  audio: IconMicrophone,
}

export function ModelPickerScreen({
  candidates,
  initialSelected,
  sourceName,
  host,
  total,
  fetching,
  onRefetch,
  onLoadMore,
  onBack,
  onConfirm,
  onResolveKind,
}: {
  candidates: PickerModel[]
  /** 已选中的模型（带类型）——重开第二屏时预勾，且确保手填过的 id 仍在池里渲染。 */
  initialSelected: PickerModel[]
  sourceName: string
  host: string
  /** 拉到的总数（= candidates.length，单独传以便文案稳定）。 */
  total: number
  fetching: boolean
  onRefetch: () => void
  onLoadMore?: () => void
  onBack: () => void
  onConfirm: (selected: PickerModel[], verifyGeneration: boolean) => void
  /** 手填未列出的 id 时，向宿主问类型（宿主包 bridge.guessKinds）；缺省按 text。 */
  onResolveKind?: (id: string) => Promise<string>
}): React.JSX.Element {
  const { t } = useTranslation()
  const [selected, setSelected] = React.useState<Set<string>>(() => new Set(initialSelected.filter(m => !isRetiredModelKind(m.kind)).map(m => m.id)))
  const [manual, setManual] = React.useState<PickerModel[]>([])
  const [manualInput, setManualInput] = React.useState('')
  const [query, setQuery] = React.useState('')
  const [verifyGeneration, setVerifyGeneration] = React.useState(false)

  // 池 = 手填 ∪ 已选 ∪ 拉到的（去重保首次）。已选放在拉取之前，保证手动加过的 id 仍渲染、
  // 且用户改过的类型优先于启发式猜测。
  const pool = React.useMemo(() => {
    const seen = new Set<string>()
    const out: PickerModel[] = []
    for (const m of [...manual, ...initialSelected, ...candidates]) {
      const id = m.id.trim()
      if (!id || seen.has(id) || isRetiredModelKind(m.kind)) continue
      seen.add(id)
      out.push({ id, kind: m.kind })
    }
    return out
  }, [candidates, manual, initialSelected])

  const q = query.trim().toLowerCase()
  const visible = React.useMemo(() => q ? pool.filter(m => m.id.toLowerCase().includes(q)) : pool, [q, pool])
  const groups = React.useMemo(() => groupModelsByKind(visible), [visible])

  const toggle = React.useCallback((id: string) => {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const toggleGroup = React.useCallback((ids: string[]) => {
    setSelected(prev => {
      const next = new Set(prev)
      const allOn = ids.every(id => next.has(id))
      for (const id of ids) {
        if (allOn) next.delete(id)
        else next.add(id)
      }
      return next
    })
  }, [])

  const addManual = React.useCallback(async () => {
    const id = manualInput.trim()
    if (!id) return
    setManualInput('')
    if (pool.some(m => m.id === id)) { setSelected(prev => new Set(prev).add(id)); return }
    let kind = 'text'
    if (onResolveKind) { try { kind = await onResolveKind(id) } catch { /* 退回 text */ } }
    setManual(prev => [{ id, kind }, ...prev])
    setSelected(prev => new Set(prev).add(id))
  }, [manualInput, pool, onResolveKind])

  const confirm = React.useCallback(() => {
    onConfirm(pool.filter(m => selected.has(m.id)), verifyGeneration)
  }, [pool, selected, onConfirm, verifyGeneration])

  const count = selected.size

  return (
    <Stack gap={10}>
      {/* 头：返回 + 标题 + 重新拉取 */}
      <Group justify="space-between" align="center" wrap="nowrap">
        <Group gap={8} align="center" wrap="nowrap">
          <button
            type="button"
            onClick={onBack}
            aria-label={t('common.back')}
            className="inline-flex text-oxlyc-ink-60 hover:text-oxlyc-ink"
          >
            <IconArrowLeft size={18} stroke={1.7} />
          </button>
          <Text size="md" fw={600} c="var(--oxlyc-ink)">{t('onboardingProviders.modelControls.pickerTitle')}</Text>
        </Group>
        <DesignButton variant="subtle" leftSection={<IconRefresh size={13} />} onClick={onRefetch} loading={fetching} disabled={fetching}>
          {t('onboardingProviders.modelControls.refetch')}
        </DesignButton>
      </Group>
      {onLoadMore && <DesignButton variant="subtle" onClick={onLoadMore} disabled={fetching}>{t('onboardingProviders.vendorCard.loadMoreModels')}</DesignButton>}

      {/* 来源行：来源名 · host · 拉到 N 个 */}
      <Text size="xs" c="var(--oxlyc-ink-60)" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {[sourceName, host, total > 0 ? t('onboardingProviders.modelControls.fetchedCount', { count: total }) : ''].filter(Boolean).join(' · ')}
      </Text>

      <DesignSearchInput value={query} onChange={setQuery} placeholder={t('onboardingProviders.modelControls.searchIdPlaceholder')} className="w-full" />

      {/* 计数 + 清空 */}
      <Group justify="space-between" align="center">
        <Text size="sm" c="var(--oxlyc-ink-60)">
          {t('onboardingProviders.modelControls.pickerSelected', { count })}{total > 0 ? t('onboardingProviders.modelControls.pickerTotal', { count: total }) : ''}
        </Text>
        <ModelSelectionButton selected={visible.filter(model => selected.has(model.id)).length} total={visible.length}
          scope={t('onboardingProviders.modelControls.allModels')} onClick={() => toggleGroup(visible.map(model => model.id))} />
        {count > 0 && (
          <button type="button" onClick={() => setSelected(new Set())} className="text-body-sm text-oxlyc-ink-40 hover:text-oxlyc-ink-60">
            {t('onboardingProviders.modelControls.clear')}
          </button>
        )}
      </Group>

      {/* 分组清单 */}
      <Stack gap={4} mah={260} style={{ overflowY: 'auto' }}>
        {groups.length === 0 ? (
          <Text size="sm" c="var(--oxlyc-ink-40)" py={16} ta="center">
            {pool.length === 0 ? t('onboardingProviders.modelControls.endpointEmpty') : t('onboardingProviders.modelControls.noMatchingModels')}
          </Text>
        ) : (
          groups.map(({ kind, models }) => {
            const ids = models.map(m => m.id)
            const Icon = KIND_ICON[kind] ?? IconMessage
            return (
              <ModelCategory key={`${kind}:${q}`} defaultExpanded={Boolean(q)} label={
                  <span className="inline-flex items-center gap-1.5">
                    <Icon size={14} stroke={1.6} style={{ color: 'var(--oxlyc-ink-60)' }} />
                    <Text size="xs" fw={600} c="var(--oxlyc-ink-60)">
                      {kind in KIND_ICON ? t(`onboardingProviders.modelControls.kind.${kind}` as 'onboardingProviders.modelControls.kind.text') : kind} <Text span fw={400} c="var(--oxlyc-ink-40)">{models.length}</Text>
                    </Text>
                  </span>
                } actions={
                  <ModelSelectionButton selected={ids.filter(id => selected.has(id)).length} total={ids.length}
                    scope={kind in KIND_ICON ? t(`onboardingProviders.modelControls.kind.${kind}` as 'onboardingProviders.modelControls.kind.text') : kind}
                    onClick={() => toggleGroup(ids)} />
                }>
                {() => models.map(m => <PickerRow key={m.id} id={m.id} selected={selected.has(m.id)} onToggle={toggle} />)}
              </ModelCategory>
            )
          })
        )}
      </Stack>

      {/* 手填未列出的 id（逃生口） */}
      <Group gap={6} wrap="nowrap" align="center">
        <DesignTextInput
          value={manualInput}
          onChange={e => setManualInput(e.currentTarget.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void addManual() } }}
          placeholder={t('onboardingProviders.modelControls.manualPlaceholder')}
          style={{ flex: 1 }}
        />
        <DesignButton variant="subtle" leftSection={<IconPlus size={14} />} onClick={() => void addManual()} disabled={!manualInput.trim()}>
          {t('onboardingProviders.modelControls.add')}
        </DesignButton>
      </Group>

      {/* 底：取消 + 添加 N */}
      <DesignCheckbox checked={verifyGeneration} onChange={event => setVerifyGeneration(event.currentTarget.checked)}
        label={t('onboardingProviders.adapterVerification.paidOptIn')} />
      <Text size="xs" c="var(--oxlyc-ink-60)">{t('onboardingProviders.adapterVerification.configureHint')}</Text>
      <Group justify="flex-end" gap={8} pt={2}>
        <DesignButton variant="subtle" onClick={onBack}>{t('common.cancel')}</DesignButton>
        <DesignButton variant="filled" leftSection={<IconCheck size={14} />} onClick={confirm} disabled={count === 0}>
          {t('onboardingProviders.modelControls.addModels', { count })}
        </DesignButton>
      </Group>
    </Stack>
  )
}

const PickerRow = React.memo(function PickerRow({ id, selected, onToggle }: { id: string; selected: boolean; onToggle: (id: string) => void }) {
  return <button type="button" aria-pressed={selected} onClick={() => onToggle(id)}
    className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-oxlyc text-left w-full transition-colors duration-100 hover:bg-oxlyc-ink-05">
    <span aria-hidden="true" className={cn('size-[18px] shrink-0 rounded-oxlyc-sm border grid place-items-center', selected ? 'bg-oxlyc-accent border-oxlyc-accent text-oxlyc-paper' : 'border-oxlyc-ink-20 text-transparent')}><IconCheck size={12} stroke={2.4} /></span>
    <span className="text-body-sm text-oxlyc-ink truncate" style={{ fontFamily: 'var(--oxlyc-font-mono, monospace)' }}>{id}</span>
  </button>
})
