import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { translateDoubaoPickerLabel, translateModelDisplayText } from '../../../i18n/modelDisplayText'
import { isDoubaoMediaVendor, isNativeMediaVendor } from '../../../desktop/nativeMediaBridgeTypes'
import { nodeSelectedModelAddress } from './controls/parameterControlModel'
import { supportsDoubaoDesktop } from '../../../../electron/shared/canvasClientSetup'
import { getDesktopBridge } from '../../../desktop/bridge'
import { watchMediaModelPicker } from '../../../config/nativeMediaRefresh'
import { IconAspectRatio, IconChevronDown, IconCheck, IconAdjustmentsHorizontal } from '@tabler/icons-react'
import { cn } from '../../../utils/cn'
import { DesignSwitch, OxlycSegmented, OxlycSelect, type OxlycSegmentedOption } from '../../../design'
import { formatVideoOptionLabel, type ModelParameterControl } from '../../../config/modelCatalogMeta'
import type { ModelOption } from '../../../config/models'
import {
  type DynamicCatalogControl,
  type DynamicModelControl,
  catalogControlInitialValue,
  controlInitialValue,
  controlValueToString,
  isParameterControl,
  optionLabel,
  optionValue,
} from './controls/parameterControlModel'
import { commonRatioSortKey, normalizeAspectRatioToWH } from './aspectRatio'
import { resolveArchetypeForOption } from './nodeModelArchetype'
import { useDedupedModelSelect } from '../../common/useDedupedModelSelect'
import { localizeAutoOption } from './parameterOptionPresentation'
import type { ArchetypeModeChoice } from './controls/archetypeMeta'
import { parameterGroup, parameterGroupOrder, parameterLabel, parameterValue, parameterEnabled, parameterToggleValues } from './groupedParameterModel'
import ParameterSummaryContent from './ParameterSummaryContent'
import { rememberInlineParameterPresentation } from './inlineParameterPresentation'
import { fixedGenerationOutputCount, GENERATION_VARIANT_COUNTS, type GenerationVariantCount } from './generationVariantCount'
import OptionalParameterSlider from './OptionalParameterSlider'
import SeedParameterControl from './SeedParameterControl'
import './nodeInlineComposer.css'

type InlineParameterBarProps = {
  inline?: boolean
  separateOutputs?: { modelLabel: string; countLabel: (value: string) => string }
  mediaNode?: boolean
  /** Keep model menus and parameter popovers inside a native modal's top layer. */
  portalTarget?: HTMLElement | null
  alwaysShowAdvanced?: boolean
  quantity?: GenerationVariantCount
  onQuantityChange?: (value: GenerationVariantCount) => void
  quantityDisabled?: boolean
  modelOptions: readonly ModelOption[]
  modelCatalogStatus: { message: string; status?: string }
  renderedControls: DynamicModelControl[]
  selectedModelOption: ModelOption | null
  archetype: ReturnType<typeof resolveArchetypeForOption> // kept for prop compat, no longer used in render
  meta: Record<string, unknown>
  lastSubmittedSeed?: number
  onModelChange: (value: string, vendor?: string) => void
  onCatalogControlChange: (control: DynamicCatalogControl, value: string) => void
  onParameterControlChange: (control: ModelParameterControl, value: string) => void
  /** 变体（型号）小下拉：和模型芯片并排在底栏（用户拍板）。无变体的模型传空数组 → 不显示。 */
  variantChoices?: readonly { id: string; label: string }[]
  activeVariantId?: string
  onVariantSelect?: (id: string) => void
  automaticMode?: boolean
  modeChoices?: ArchetypeModeChoice[]
  activeModeId?: string
  onModeSelect?: (id: string) => void
}

// Model and mode retain independent menus; a single summary opens all output parameters.
// Secondary model capabilities live in the final advanced-settings button.

/** 比例文本（"16:9"）→ 宽高比小图形（描边矩形，最长边 18px）。
 *  value 和 label 都试（图片模型 size 值常是像素 "1024x1024"，label 才是 "16:9"——只看 value 会漏画）。 */
function ratioShape(isAuto: boolean, ...candidates: string[]): React.JSX.Element | null {
  if (isAuto) return <IconAspectRatio aria-hidden size={18} stroke={1.6} />
  for (const candidate of candidates) {
    const m = /^(\d{1,3}):(\d{1,3})$/.exec(String(candidate || '').trim())
    if (!m) continue
    const w = Number(m[1])
    const h = Number(m[2])
    if (!w || !h) continue
    const scale = 18 / Math.max(w, h)
    return (
      <span
        aria-hidden
        className="block"
        // 描边用 inline style 而非 Tailwind 任意值类（border-[1.4px]）：dev 的 tailwind 生成缓存
        // 可能缺新任意值类 → 描边宽 0 图形隐身（2026-07-17 用户 dev 实况）。inline 不依赖生成。
        style={{
          width: Math.max(6, Math.round(w * scale)),
          height: Math.max(6, Math.round(h * scale)),
          border: '1.4px solid currentColor',
        }}
      />
    )
  }
  return null
}

/** 组级双行 label：图形槽（固定 18px 高，无图形项留空占位）+ 文字——跨项等高，文字基线对齐。
 *  只要组内任一项画得出图形，整组统一双行（此前有/无图形混排 → 项目高低参差，2026-07-17 用户截图）。
 *  槽高 inline style（不用 h-[18px] 任意值类——dev tailwind 缓存缺类会静默塌）。 */
function shapedGroupLabel(text: string, shape: React.JSX.Element | null): React.ReactNode {
  return (
    <>
      <span className="flex items-center justify-center" style={{ height: 18 }} aria-hidden>
        {shape}
      </span>
      <span className="leading-none">{text}</span>
    </>
  )
}

/** 摘要 pill 的单参数短文本：当前值的纯 label（不带价签）。boolean=开显示参数名/关跳过；空值跳过。 */
function summaryPart(control: DynamicModelControl, meta: Record<string, unknown>, autoLabel: string): string {
  if (!isParameterControl(control)) {
    const value = catalogControlInitialValue(control, meta)
    const matched = control.options.find((o) => optionValue(o) === value)
    const label = matched ? (typeof matched === 'string' ? matched : matched.label) : value
    return localizeAutoOption(value, label, autoLabel).text
  }
  if (control.type === 'boolean') {
    return (controlInitialValue(control, meta) || 'false') === 'true' ? control.label : ''
  }
  const value = controlInitialValue(control, meta)
  const matched = control.options.find((o) => controlValueToString(o.value) === value)
  if (!matched && !value) return ''
  const label = matched ? matched.label : value.length > 8 ? `${value.slice(0, 8)}…` : value
  return localizeAutoOption(value, label, autoLabel).text
}

export default function InlineParameterBar({
  inline = false,
  separateOutputs,
  mediaNode = false,
  portalTarget,
  alwaysShowAdvanced = false,
  quantity = 1,
  onQuantityChange,
  quantityDisabled = false,
  modelOptions,
  modelCatalogStatus,
  renderedControls,
  selectedModelOption,
  meta,
  lastSubmittedSeed,
  onModelChange,
  onCatalogControlChange,
  onParameterControlChange,
  variantChoices,
  activeVariantId,
  onVariantSelect,
  automaticMode = false,
  modeChoices = [],
  activeModeId = '',
  onModeSelect,
}: InlineParameterBarProps): React.JSX.Element {
  const { t } = useTranslation()
  const nativeNotice = (meta.nativeMedia as { parameterNotice?: string } | undefined)?.parameterNotice
  const parameterListId = React.useId()
  const [customKeys, setCustomKeys] = React.useState<string[]>([])
  React.useEffect(() => { setCustomKeys([]) }, [selectedModelOption?.vendor, selectedModelOption?.value])
  // 去重选择 view-model（hook 必须在任何早返回前调用）。
  const modelSelect = useDedupedModelSelect(
    modelOptions,
    selectedModelOption?.value || '',
    onModelChange,
    selectedModelOption?.vendor,
  )

  const outputControls = renderedControls.filter(control => parameterGroup(control) !== 'advanced')
    .sort((a, b) => parameterGroupOrder.indexOf(parameterGroup(a)) - parameterGroupOrder.indexOf(parameterGroup(b)))
  const advancedControls = renderedControls.filter(control => parameterGroup(control) === 'advanced')
  const audioControl = outputControls.find(control => parameterGroup(control) === 'audio')
  const countControl = outputControls.find(control => parameterGroup(control) === 'count')
  const fixedCount = fixedGenerationOutputCount(selectedModelOption?.meta)
  const audioEnabled = audioControl ? parameterEnabled(parameterValue(audioControl, meta)) : undefined
  const summaryParts = outputControls.filter(control => !['audio', 'count'].includes(parameterGroup(control)))
    .map(control => parameterLabel(control, meta)).filter(Boolean)
  if (fixedCount) summaryParts.push(t('generationCommon.parameters.fixedOutputCount', { count: fixedCount }))
  else if (countControl || onQuantityChange) summaryParts.push(t('generationCommon.parameters.countShort', { count: countControl ? parameterValue(countControl, meta) : quantity }))
  const summaryText = inline ? [...summaryParts, ...(audioControl ? [t(`generationCommon.parameters.${audioEnabled ? 'audioOn' : 'audioOff'}`)] : [])].join(' · ')
    : [...renderedControls.map(control => summaryPart(control, meta, t('generationCommon.parameters.auto'))).filter(Boolean), ...(fixedCount ? [t('generationCommon.parameters.fixedOutputCount', { count: fixedCount })] : [])].join(' · ')

  // ── 参数浮层：静止定位（打开定位一次，绝不跟随）。 ──
  // 打开时以 pill 中心定位一次，之后绝不跟随；比例变化通过节点原子锚定保证 pill 本身不动。
  // 摘要文本也在打开期间冻结，触发器与浮层都不需要用户追着鼠标找。
  const [panelOpen, setPanelOpen] = React.useState(false)
  const [activeControl, setActiveControl] = React.useState<string | null>(null)
  const [panelInit, setPanelInit] = React.useState<{
    left: number
    top: number
    maxHeight: number
    side: 'above' | 'below'
  } | null>(null)
  const [frozenSummary, setFrozenSummary] = React.useState('')
  const pillRef = React.useRef<HTMLButtonElement | null>(null)
  const modelTriggerRef = React.useRef<HTMLButtonElement | null>(null)
  const panelRef = React.useRef<HTMLDivElement | null>(null)
  const activeTriggerRef = React.useRef<HTMLButtonElement | null>(null)

  const PANEL_W = 320
  const PANEL_GAP = 6

  const positionPanel = React.useCallback((trigger: HTMLButtonElement) => {
    const rect = trigger.getBoundingClientRect()
    const view = trigger.ownerDocument.defaultView || window
    const vw = view.innerWidth
    const vh = view.innerHeight
    const centeredLeft = rect.left + rect.width / 2 - PANEL_W / 2
    const left = Math.min(Math.max(8, centeredLeft), Math.max(8, vw - PANEL_W - 8))
    const spaceAbove = rect.top - 12
    const spaceBelow = vh - rect.bottom - 18
    // Give the shared output panel the roomier side, including near the top of the canvas.
    const side: 'above' | 'below' = portalTarget || inline
      ? (spaceAbove >= spaceBelow ? 'above' : 'below')
      : (spaceAbove >= 240 ? 'above' : 'below')
    const available = side === 'above' ? spaceAbove : spaceBelow
    const maxHeight = Math.max(0, Math.min(inline ? 680 : side === 'above' || portalTarget ? 560 : 420, available))
    // above 用 bottom 锚（面板实高小于 maxHeight 时依然贴住 pill 顶）；below 用 top 锚。
    const top = side === 'above' ? vh - rect.top + PANEL_GAP : rect.bottom + PANEL_GAP
    setPanelInit({ left, top, maxHeight, side })
  }, [inline, portalTarget])

  const openPanel = (trigger = pillRef.current, controlKey: string | null = null): void => {
    if (!trigger) return
    activeTriggerRef.current = trigger
    setActiveControl(controlKey)
    positionPanel(trigger)
    setFrozenSummary(summaryText)
    setPanelOpen(true)
  }
  const closePanel = React.useCallback((): void => {
    setPanelOpen(false)
    setPanelInit(null)
  }, [])

  React.useEffect(() => {
    if (!panelOpen) return
    const panelDocument = panelRef.current?.ownerDocument || document
    const view = panelDocument.defaultView || window
    const onResize = () => { if (activeTriggerRef.current) positionPanel(activeTriggerRef.current) }
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node
      // 防御：panelRef 尚未挂上（portal 首帧/HMR 重建瞬间）时绝不误关——否则点面板内选项
      // 会被当成「点外面」把面板关掉，表现为「点击不了」。
      if (!panelRef.current) return
      if (panelRef.current.contains(target)) return
      if (activeTriggerRef.current?.contains(target)) return
      closePanel()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      const modal = event.target instanceof view.Element && event.target.closest('dialog:modal')
      if (modal && !modal.contains(panelRef.current)) return
      if (portalTarget) event.preventDefault()
      event.stopPropagation()
      closePanel()
      activeTriggerRef.current?.focus()
    }
    panelDocument.addEventListener('pointerdown', onPointerDown, true)
    view.addEventListener('keydown', onKeyDown, true)
    if (portalTarget) view.addEventListener('resize', onResize)
    const editor = activeTriggerRef.current?.closest('[data-expanded-node-prompt]')
    const observer = editor && new ResizeObserver(onResize)
    if (editor && observer) {
      observer.observe(editor)
      const panel = editor.querySelector('.expanded-prompt')
      if (panel) observer.observe(panel)
    }
    return () => {
      observer?.disconnect()
      panelDocument.removeEventListener('pointerdown', onPointerDown, true)
      view.removeEventListener('keydown', onKeyDown, true)
      if (portalTarget) view.removeEventListener('resize', onResize)
    }
  }, [panelOpen, closePanel, portalTarget, positionPanel])

  React.useEffect(() => {
    if (!panelOpen) return
    const panel = panelRef.current
    const selected = panel?.querySelector<HTMLElement>('button[aria-pressed="true"]')
    const target = selected ?? panel?.querySelector<HTMLElement>('button, input')
    target?.focus()
  }, [panelOpen, activeControl])

  // 面板打开期间 pill 文本冻结（宽度稳定）；关闭后回到实时值。
  const pillText = panelOpen ? frozenSummary : summaryText

  if (modelOptions.length === 0 && !inline) {
    return (
      <button
        type="button"
        className={cn(
          'inline-flex items-center gap-1.5 h-7 px-3 rounded-full border border-oxlyc-accent/30',
          'bg-oxlyc-accent-soft text-oxlyc-accent font-medium text-caption',
          'hover:bg-oxlyc-accent hover:text-oxlyc-paper transition-colors cursor-pointer',
        )}
        aria-label={t('generationCommon.parameters.configureModel')}
        title={t('generationCommon.parameters.openModelCatalog')}
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          window.dispatchEvent(new CustomEvent('oxlyc-open-model-catalog'))
        }}
      >
        <span className="truncate">{modelCatalogStatus.message}</span>
        <span className="shrink-0">{t('generationCommon.parameters.configure')}</span>
      </button>
    )
  }

  // 分段组（组级图形对齐）：先解析每项图形，任一有 → 整组统一双行等高（无图形项留空占位），
  // 全无 → 纯文字单行。修「有/无图形混排项目高低参差」（2026-07-17 用户截图）。
  // 比例组按常用序重排（16:9、9:16 领头，auto 类恒最前，未知保声明序殿后——用户拍板）。
  const renderSegmented = (
    label: string,
    value: string,
    rawOptions: { value: string; text: string }[],
    onChange: (value: string) => void,
  ): React.JSX.Element => {
    const hasRatios = rawOptions.some(option => ratioShape(false, option.value, option.text) !== null)
    let entries = rawOptions.map((option) => {
      const localized = localizeAutoOption(
        option.value,
        option.text,
        t('generationCommon.parameters.auto'),
      )
      return {
        ...localized,
        shape: hasRatios ? ratioShape(localized.isAuto, localized.value, localized.text) : null,
      }
    })
    const anyShape = entries.some((e) => e.shape)
    if (anyShape) {
      // Array.sort 稳定：同键项保持声明相对序。
      const rank = (entry: typeof entries[number]) => {
        const wh = normalizeAspectRatioToWH(entry.value) ?? normalizeAspectRatioToWH(entry.text)
        const preferred = ['16:9', '21:9', '9:16'].indexOf(wh || '')
        return inline && preferred >= 0 ? preferred - 100 : commonRatioSortKey(entry.value, entry.text)
      }
      entries = [...entries].sort((a, b) => rank(a) - rank(b))
    }
    if (inline) return <div className={anyShape ? 'node-inline-parameter-grid' : 'node-inline-parameter-options node-inline-parameter-options--grid'}
      role="group" aria-label={label}>
      {entries.map(option => <button type="button" key={option.value} aria-pressed={value === option.value}
        onClick={() => { onChange(option.value); if (activeControl && activeControl !== 'advanced' && option.value !== '__custom__') { closePanel(); activeTriggerRef.current?.focus() } }}>
        {anyShape ? shapedGroupLabel(option.text, option.shape) : option.text}
        {value === option.value ? <IconCheck size={12} aria-hidden /> : null}
      </button>)}
    </div>
    const options: OxlycSegmentedOption[] = entries.map((o) => ({
      value: o.value,
      label: anyShape ? shapedGroupLabel(o.text, o.shape) : o.text,
      title: o.text,
    }))
    return (
      <OxlycSegmented
        ariaLabel={label}
        value={value}
        options={options}
        // 双行组无需再撑最小高：每项都带 18px 图形槽（含空占位）→ 内容自然等高。
        onChange={onChange}
      />
    )
  }

  // 面板参数组：候选项 → 分段；boolean → Switch；数值带 min/max → 滑杆；其余自由数值/文本 → 输入行。
  const renderPanelGroup = (control: DynamicModelControl): React.JSX.Element => {
    // boolean → Switch 行（label 左、开关右，2026-07-17 用户拍板）；组标题即行标题，不再另起。
    const toggleValues = parameterToggleValues(control)
    if (toggleValues && parameterGroup(control) !== 'audio') {
      const on = parameterEnabled(parameterValue(control, meta))
      return (
        <div key={control.key} className="flex items-center justify-between gap-2" style={{ minHeight: 26 }}>
          <div className="text-micro font-semibold leading-none text-oxlyc-ink-40">{control.label}</div>
          <DesignSwitch
            size="sm"
            color="var(--oxlyc-accent)"
            aria-label={control.label}
            checked={on}
            onChange={(e) => {
              const value = e.currentTarget.checked ? toggleValues.on : toggleValues.off
              if (isParameterControl(control)) onParameterControlChange(control, value)
              else onCatalogControlChange(control, value)
            }}
          />
        </div>
      )
    }
    const body = ((): React.JSX.Element => {
      if (parameterGroup(control) === 'audio' && toggleValues) {
        return renderSegmented(control.label, parameterValue(control, meta), [{ value: toggleValues.on, text: t('generationCommon.parameters.audioOn') }, { value: toggleValues.off, text: t('generationCommon.parameters.audioOff') }], value => {
          if (isParameterControl(control)) onParameterControlChange(control, value)
          else onCatalogControlChange(control, value)
        })
      }
      if (!isParameterControl(control)) {
        return renderSegmented(
          control.label,
          catalogControlInitialValue(control, meta),
          control.options.map((o) => ({ value: optionValue(o), text: optionLabel(o) })),
          (v) => onCatalogControlChange(control, v),
        )
      }
      if (control.type === 'select' && control.options.length > 0) {
        const current = controlInitialValue(control, meta)
        const custom = control.allowCustom && (customKeys.includes(control.key) || current !== '' && !control.options.some(option => controlValueToString(option.value) === current))
        const choices = renderSegmented(
          control.label,
          custom ? '__custom__' : current,
          [...(control.optional ? [{ value: '', text: t('generationCommon.parameters.auto') }] : []), ...control.options.map((o) => ({
            value: controlValueToString(o.value),
            text: formatVideoOptionLabel(o.label, o.priceLabel),
          })), ...(control.allowCustom ? [{ value: '__custom__', text: t('generationCommon.parameters.custom') }] : [])],
          (v) => {
            setCustomKeys(keys => v === '__custom__' ? [...new Set([...keys, control.key])] : keys.filter(key => key !== control.key))
            if (v !== '__custom__') onParameterControlChange(control, v)
          },
        )
        return <>{choices}{control.allowCustom && (custom || current === '') ? <input className="bg-transparent border border-oxlyc-line rounded-oxlyc px-2.5 text-caption text-oxlyc-ink-80" style={{ height: 30 }}
          aria-label={`${control.label}：${t('generationCommon.parameters.custom')}`} placeholder={control.placeholder || t('generationCommon.parameters.custom')} value={current}
          onChange={event => onParameterControlChange(control, event.target.value)} /> : null}</>
      }
      if (control.type === 'number' && control.randomMode === 'omit') {
        return <SeedParameterControl key={`${selectedModelOption?.vendor}:${selectedModelOption?.value}:${control.key}`}
          control={control} current={controlInitialValue(control, meta)} lastSubmittedSeed={lastSubmittedSeed}
          onChange={value => onParameterControlChange(control, value)} />
      }
      // 数值 + min/max（时长秒数这类连续档）→ 滑杆 + 当前值（2026-07-17 用户拍板）。
      if (control.type === 'number' && typeof control.min === 'number' && typeof control.max === 'number' && control.max - control.min <= 10000) {
        return <OptionalParameterSlider control={{ ...control, min: control.min, max: control.max }} current={controlInitialValue(control, meta)} onChange={value => onParameterControlChange(control, value)} />
      }
      // 自由数值/文本（无候选项、无范围）：面板内输入行。
      return (
        <label
          className={cn(
            'flex items-center gap-2 px-2.5 rounded-oxlyc border border-oxlyc-line min-w-0 focus-within:border-oxlyc-accent',
          )}
          style={{ height: 30 }}
        >
          <input
            className={cn(
              'flex-1 appearance-none bg-transparent border-0 outline-0 text-caption text-oxlyc-ink-80 min-w-0',
            )}
            aria-label={control.label}
            type={control.type === 'number' ? 'number' : 'text'}
            value={controlInitialValue(control, meta)}
            min={control.min}
            max={control.max}
            step={control.step}
            placeholder={control.placeholder}
            list={control.options.length ? `${parameterListId}-${control.key}` : undefined}
            onChange={(e) => onParameterControlChange(control, e.target.value)}
          />
          {control.options.length ? <datalist id={`${parameterListId}-${control.key}`}>
            {control.options.map(option => <option key={String(option.value)} value={String(option.value)}>{option.label}</option>)}
          </datalist> : null}
        </label>
      )
    })()
    return (
      <div key={control.key} className="flex flex-col gap-1.5">
        <div className="text-micro font-semibold leading-none text-oxlyc-ink-40">{control.label}</div>
        {body}
        {isParameterControl(control) && control.description ? <div className="text-micro text-oxlyc-ink-60 leading-relaxed">{translateModelDisplayText(control.description)}</div> : null}
      </div>
    )
  }

  const hasProvider = modelSelect.providerOptions.length > 1
  const hasPanel = alwaysShowAdvanced || Boolean(onQuantityChange) || renderedControls.length > 0 || hasProvider || Boolean(variantChoices && variantChoices.length > 1) || modeChoices.length > 1
  const activeMode = modeChoices.find(mode => mode.id === activeModeId)
  const hasAdvanced = advancedControls.length > 0 || hasProvider || Boolean(variantChoices && variantChoices.length > 1)

  if (inline) rememberInlineParameterPresentation(meta, renderedControls, alwaysShowAdvanced || hasAdvanced)

  const modelActions = []
  if (!modelOptions.length) modelActions.push({
    label: t('generationCommon.parameters.configure'),
    onSelect: () => window.dispatchEvent(new CustomEvent('oxlyc-open-model-catalog')),
  })
  const outputButtons = inline && separateOutputs ? parameterGroupOrder.flatMap<{ group: string; label: string; value: string }>(group => {
    if (group === 'advanced') return []
    const controls = outputControls.filter(control => parameterGroup(control) === group)
    if (group === 'count') {
      if (!fixedCount && !countControl && !onQuantityChange) return []
      const count = fixedCount ?? (countControl ? parameterValue(countControl, meta) : quantity)
      return [{ group, label: t('generationCommon.parameters.outputCount') + ' · ' + count, value: separateOutputs.countLabel(String(count)) }]
    }
    if (!controls.length) return []
    const values = controls.map(item => parameterLabel(item, meta) || t('generationCommon.parameters.auto'))
    const label = controls.map((item, index) => item.label + ' · ' + values[index]).join(' / ')
    const resolution = group === 'resolution' && values.find(value => /^\d+(\.\d+)?\s*(K|P|×|x)/iu.test(value))
    return [{ group, label, value: resolution || values[0].split(' - ')[0] }]
  }) : undefined
  const showCount = !activeControl || activeControl === 'count'
  const savedModel = nodeSelectedModelAddress(meta)
  const missingNativeModel = mediaNode && !selectedModelOption && savedModel.modelKey &&
    isNativeMediaVendor(savedModel.vendorKey) && modelCatalogStatus.status !== 'loading' &&
    typeof meta.modelLabel === 'string' && meta.modelLabel ? translateDoubaoPickerLabel(meta.modelLabel) : ''
  const desktop = getDesktopBridge()
  if (inline && mediaNode && desktop?.nativeMedia && supportsDoubaoDesktop(desktop.platform) && !modelOptions.some(option => isDoubaoMediaVendor(option.vendor))) {
    modelActions.push({
      label: t('generationCommon.parameters.connectDoubao'),
      onSelect: () => window.dispatchEvent(new CustomEvent('oxlyc-open-model-catalog', { detail: { account: 'doubao' } })),
    })
  }

  return (
    <div className={cn('generation-canvas-v2-node__params--parameters', 'flex items-center gap-2 min-w-0')}>
      {inline && separateOutputs && <span className="node-output-model-label">{separateOutputs.modelLabel}</span>}
      <OxlycSelect
        portalTarget={portalTarget}
        triggerRef={modelTriggerRef}
        onMenuOpen={mediaNode ? watchMediaModelPicker : undefined}
        title={selectedModelOption?.label || missingNativeModel || modelCatalogStatus.message}
        ariaLabel={t('generationCommon.parameters.model')}
        placeholder={missingNativeModel || t('generationCommon.parameters.selectModel')}
        triggerBadge={missingNativeModel ? { text: t('generationCommon.parameters.modelUnavailable'), tone: 'muted' } : undefined}
        triggerMaxWidth={inline ? undefined : 150}
        className={inline ? 'node-inline-composer__model' : undefined}
        searchable={inline}
        position={inline && !portalTarget ? 'top-start' : 'bottom-start'}
        allowFlip={!inline || Boolean(portalTarget)}
        value={modelSelect.modelValue}
        options={modelSelect.modelOptions}
        onChange={modelSelect.onModelPick}
        footerActions={modelActions}
        onFavoriteToggle={modelSelect.onModelFavoriteToggle}
        favoriteActionLabel={option => t(`generationCommon.parameters.${option.favorite ? 'unfavoriteModel' : 'favoriteModel'}`, { model: option.label })}
      />
      {inline && automaticMode && activeMode ? <span className="node-inline-composer__mode" title={activeMode.hint}>{activeMode.vendorTerm}</span> : inline && modeChoices.length > 1 ? <OxlycSelect
        portalTarget={portalTarget}
        ariaLabel={t('generationCommon.parameters.generationMode')}
        className="node-inline-composer__mode"
        title={activeMode?.hint}
        value={activeModeId}
        options={modeChoices.map(mode => ({ value: mode.id, label: mode.vendorTerm }))}
        onChange={value => onModeSelect?.(value)} position="top-start" allowFlip={Boolean(portalTarget)}
      /> : null}
      {/* 变体（型号）小下拉：紧跟模型芯片（身份级，恒内联）。有变体的模型才显示。 */}
      {!inline && variantChoices && variantChoices.length > 1 ? (
        <OxlycSelect
          portalTarget={portalTarget}
          ariaLabel={t('generationCommon.parameters.variant')}
          leadingLabel={t('generationCommon.parameters.variant')}
          value={activeVariantId || ''}
          options={variantChoices.map((v) => ({ value: v.id, label: v.label }))}
          onChange={(v) => onVariantSelect?.(v)}
        />
      ) : null}
      {/* 摘要 pill：当前参数一句话，点开统一参数面板。 */}
      {hasPanel ? (
        <>
          {outputButtons ? <div className="node-output-buttons">
            {outputButtons.map(({ group, label, value }) => <button type="button" key={group} data-inline-output={group}
              aria-label={label} title={label}
              aria-haspopup="dialog" aria-expanded={panelOpen && activeControl === group}
              onClick={event => panelOpen && activeControl === group ? closePanel() : openPanel(event.currentTarget, group)}>
              {group === 'ratio' && <IconAspectRatio size={16} aria-hidden />}
              <span>{value}</span><IconChevronDown size={14} aria-hidden />
            </button>)}
          </div> : <button
            ref={pillRef}
            data-inline-summary
            type="button"
            aria-label={t('generationCommon.parameters.generationParameters')}
            aria-expanded={panelOpen && !activeControl}
            aria-haspopup="dialog"
            title={summaryText || t('generationCommon.parameters.generationParameters')}
            onClick={() => (panelOpen && !activeControl ? closePanel() : openPanel())}
            className={inline ? 'node-inline-composer__summary' : cn(
              'inline-flex items-center gap-1 h-7 pl-2.5 pr-2 rounded-pill border border-oxlyc-line bg-oxlyc-ink-05',
              'w-[110px] shrink-0 justify-between text-caption text-oxlyc-ink-80 cursor-pointer min-w-0',
              'hover:border-oxlyc-ink-20 focus:outline-none focus-visible:border-oxlyc-accent',
            )}
          >
            {inline ? <ParameterSummaryContent parts={summaryParts} audio={audioEnabled} open={panelOpen && !activeControl} /> : <>
            <span className="min-w-0 truncate" style={{ maxWidth: 240 }}>
              {pillText || t('generationCommon.parameters.parameters')}
            </span>
            <IconChevronDown
              size={12}
              stroke={1.6}
              className={cn(
                'shrink-0 text-oxlyc-ink-40 pointer-events-none transition-transform',
                panelOpen && 'rotate-180',
              )}
              aria-hidden
            />
            </>}
          </button>}
          {inline && (alwaysShowAdvanced || hasAdvanced) ? <button type="button" data-inline-advanced className="node-inline-composer__advanced"
            aria-label={t('generationCommon.parameters.advancedSettings')} title={t('generationCommon.parameters.advancedSettings')}
            aria-expanded={panelOpen && activeControl === 'advanced'} aria-haspopup="dialog"
            onClick={event => panelOpen && activeControl === 'advanced' ? closePanel() : openPanel(event.currentTarget, 'advanced')}>
            <IconAdjustmentsHorizontal size={16} aria-hidden />
          </button> : null}
          {/* 静止浮层（非 Popover）：打开定位一次绝不跟随——composer 已在打开期间冻结（两框皆不动）。 */}
          {panelOpen && panelInit
            ? createPortal(
                <div
                  ref={panelRef}
                  role="dialog"
                  data-generation-parameter-panel
                  data-canvas-keyboard-lock="true"
                  data-canvas-wheel-lock="true"
                  aria-label={t(activeControl === 'advanced' ? 'generationCommon.parameters.advancedSettings' : 'generationCommon.parameters.panel')}
                  // zIndex/尺寸全走 inline：z-[600] 这类新任意值类在 dev 的 tailwind 缓存里可能不存在
                  // → z 失效面板被透明层截胡「点击不了」（2026-07-17 用户 dev 实况，与图形隐身同根）。
                  className="fixed flex flex-col gap-3 overflow-y-auto rounded-oxlyc-lg border border-oxlyc-line bg-oxlyc-paper p-3"
                  style={{
                    zIndex: 600,
                    left: panelInit.left,
                    ...(panelInit.side === 'above' ? { bottom: panelInit.top } : { top: panelInit.top }),
                    width: portalTarget ? `min(${PANEL_W}px, calc(100vw - 16px))` : PANEL_W,
                    maxHeight: panelInit.maxHeight,
                    overscrollBehavior: 'contain',
                    boxShadow: 'var(--oxlyc-shadow-lg)',
                  }}
                  onPointerDown={event => event.stopPropagation()}
                  onWheel={event => event.stopPropagation()}
                >
                  <div className="text-body-sm font-semibold text-oxlyc-ink">{t(activeControl === 'advanced' ? 'generationCommon.parameters.advancedSettings' : 'generationCommon.parameters.generationParameters')}</div>
                  {inline && activeControl === 'advanced' && variantChoices && variantChoices.length > 1 ? <div className="flex flex-col gap-1.5">
                    <div className="text-micro font-semibold text-oxlyc-ink-40">{t('generationCommon.parameters.variant')}</div>
                    {renderSegmented(t('generationCommon.parameters.variant'), activeVariantId || '', variantChoices.map(variant => ({ value: variant.id, text: variant.label })), value => onVariantSelect?.(value))}
                  </div> : null}
                  {inline && activeControl === 'advanced' && !hasAdvanced ? <div className="text-caption text-oxlyc-ink-60">{t('generationCommon.parameters.noAdvancedOptions')}</div> : null}
                  {(inline ? activeControl === 'advanced' ? advancedControls : activeControl ? outputControls.filter(control => parameterGroup(control) === activeControl) : outputControls : renderedControls)
                    .filter(control => !fixedCount || parameterGroup(control) !== 'count').map(renderPanelGroup)}
                  {showCount && fixedCount ? <div className="flex flex-col gap-1.5" data-fixed-output-count={fixedCount}>
                    <div className="text-micro font-semibold text-oxlyc-ink-40">{t('generationCommon.parameters.outputCount')}</div>
                    <div className="text-caption text-oxlyc-ink-80">{t('generationCommon.parameters.fixedOutputCount', { count: fixedCount })}</div>
                    <div className="text-micro text-oxlyc-ink-60">{t('generationCommon.parameters.fixedOutputHint')}</div>
                  </div> : null}
                  {inline && showCount && !fixedCount && !countControl && onQuantityChange ? <div className="flex flex-col gap-1.5" data-inline-quantity>
                    <div className="text-micro font-semibold text-oxlyc-ink-40">{t('generationCommon.parameters.outputCount')}</div>
                    <div className="node-inline-parameter-options node-inline-parameter-options--grid" role="group" aria-label={t('generationCommon.parameters.outputCount')}>
                      {GENERATION_VARIANT_COUNTS.map(count => <button type="button" key={count} disabled={quantityDisabled} aria-pressed={quantity === count} onClick={() => onQuantityChange(count)}>{t('generationCommon.parameters.countShort', { count })}</button>)}
                    </div>
                  </div> : null}
                  {typeof nativeNotice === 'string' ? <p className="text-micro text-oxlyc-ink-60">{translateModelDisplayText(nativeNotice)}</p> : null}
                  {hasProvider && (!inline || activeControl === 'advanced') ? (
                    <div className="flex flex-col gap-1.5">
                      <div className="text-micro font-semibold leading-none text-oxlyc-ink-40">
                        {t('generationCommon.parameters.provider')}
                      </div>
                      <OxlycSegmented
                        ariaLabel={t('generationCommon.parameters.provider')}
                        value={modelSelect.providerValue}
                        options={modelSelect.providerOptions.map((o) => ({ value: o.value, label: o.label }))}
                        onChange={modelSelect.onProviderPick}
                      />
                    </div>
                  ) : null}
                </div>,
                portalTarget || document.body,
              )
            : null}
        </>
      ) : null}
    </div>
  )
}
