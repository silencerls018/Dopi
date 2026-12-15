import { matchesShotModelVendor, shotModelSnapshotLimit, shotModelSnapshotChars, shotModelFilterFromMessage, resolveShotModelVendors, type ShotModelPickerSpec } from '../shared/shotModelPicker'
import { listAvailableModels } from './availableModels'

const phaseNames = { initial: '首图', edit: '垫图改图' }

/** Old saved cards can still reopen the chooser via their “more” reply. */
export function shotModelPickerFromOldReply(message: string): ShotModelPickerSpec | undefined {
  const match = /^(?:关于“[^\r\n]+”：)?请继续列出站位(首图|垫图改图)模型，从第 ([1-9]\d{0,8}) 项开始。$/u.exec(message.trim())
  if (match) return { phase: match[1] === '首图' ? 'initial' : 'edit' }
}

export function shotModelQuestion(spec: ShotModelPickerSpec, message: string, showEmpty = false) {
  const { phase } = spec
  const name = phaseNames[phase]
  const catalog = listAvailableModels()
  const filter = shotModelFilterFromMessage(message, catalog, resolveShotModelVendors(spec, catalog))
  const candidates = catalog.filter(model => model.shotBlockingChoices?.[phase] && matchesShotModelVendor(model.vendor, filter))
  if (!showEmpty && !candidates.length && !filter.includeVendors?.length && !filter.excludeVendors?.length) {
    const capability = phase === 'initial' ? '文字生图' : '参考图编辑'
    throw new Error('当前没有可用于' + name + '的模型。请在模型管理中连接支持' + capability + '的 API 或平台，并启用相应模型。')
  }
  const names = new Map<string, number>()
  for (const model of candidates) {
    const key = JSON.stringify([model.vendorName, model.label])
    names.set(key, (names.get(key) ?? 0) + 1)
  }
  // The UI reads the complete live directory. Keep only bounded fallback options
  // for history, repeated tool receipts, and renderers that still use saved buttons.
  const options = []
  let chars = 0
  for (const model of candidates) {
    const ambiguous = names.get(JSON.stringify([model.vendorName, model.label]))! > 1
    const label = ambiguous ? model.vendor + '/' + model.modelKey + ' · ' + model.label : model.vendorName + ' · ' + model.label
    const value = model.shotBlockingChoices![phase]!
    if (value.length > 2048) continue
    chars += value.length + Math.min(label.length, 100)
    if (options.length >= shotModelSnapshotLimit || chars > shotModelSnapshotChars) break
    options.push({ id: 'model-' + options.length, label: label.slice(0, 100), value })
  }
  options.push({ id: 'later', label: '稍后选择', value: '这次先不做站位图。' })
  return { prompt: '这次站位的' + name + '用哪个模型？本机会记住该阶段的选择，下次沿用。', options, shotModelPicker: { phase, ...filter } }
}
