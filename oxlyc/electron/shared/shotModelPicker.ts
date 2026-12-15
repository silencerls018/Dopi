import { asciiControl } from './textCharacters'
import type { ShotModelPhase } from './shotBlockingModelChoice'

export type ShotModelVendorFilter = { includeVendors?: string[]; excludeVendors?: string[] }
export type ShotModelPickerSpec = ShotModelVendorFilter & { phase: ShotModelPhase }
export const shotModelSnapshotLimit = 120
export const shotModelSnapshotChars = 32000
export const shotModelAskDescription = '普通提问传 2–6 个可点击选项。用户选择或重列站位图模型时传 shotModelPicker，宿主从已连接目录显示该阶段的全部模型，可按供应商筛选。选择卡出现后等待用户回答。'
export const shotModelPickerSchema = { type: 'object', additionalProperties: false, required: ['phase'], properties: {
  phase: { type: 'string', enum: ['initial', 'edit'], description: '首图为 initial，垫图改图为 edit。' },
  includeVendors: { type: 'array', maxItems: 32, items: { type: 'string', minLength: 1, maxLength: 128 }, description: '只展示指定目录 vendor。' },
  excludeVendors: { type: 'array', maxItems: 32, items: { type: 'string', minLength: 1, maxLength: 128 }, description: '不展示指定目录 vendor。沿用用户此前明确的筛选。' },
} }
type Vendor = { vendor: string; vendorName?: string }
const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')

export function readShotModelPicker(value: unknown): ShotModelPickerSpec | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const row = value as Record<string, unknown>
  if (row.phase !== 'initial' && row.phase !== 'edit' || Object.keys(row).some(key => !['phase','includeVendors','excludeVendors'].includes(key))) return
  const spec: ShotModelPickerSpec = { phase: row.phase }
  for (const key of ['includeVendors', 'excludeVendors'] as const) {
    const list = row[key]
    if (list === undefined) continue
    if (!Array.isArray(list) || list.length > 32 || !list.every(name => typeof name === 'string' && name.trim() && name.length <= 128 && !asciiControl.test(name))) return
    if (list.length) spec[key] = [...new Set(list.map(name => name.trim()))]
  }
  return spec
}

export function matchesShotModelVendor(vendor: string, filter: ShotModelVendorFilter = {}): boolean {
  return (!filter.includeVendors?.length || filter.includeVendors.includes(vendor)) && !filter.excludeVendors?.includes(vendor)
}

const selectionFollowup = /(?:让我|我要|我自己|我来|给我)(?:自己)?选|(?:直接|全部|所有).{0,8}(?:列出|列给|显示|展开|列一下)|(?:列出|列下|列一下|展开|给出|显示).{0,8}(?:全[部都]|所有)|下(?:拉|来)(?:菜单|列表|选项|框)|(?:最多|只能|只)(?:显示|列出)?\s*[\d一二两三四五六七八九十]+\s*个?(?:按钮|选项)|更多可用模型|换一[组批](?:可用)?(?:模型|选项)|不限(?:平台|供应商)|取消(?:平台|供应商)?筛选/iu
export function isShotModelSelectionFollowup(message: string): boolean {
  if (!message.trim() || message.length > 1000 || /(?:生成|制作|剪辑|导出)(?:普通|一个|一段)?视频|(?:整理|移动|删除|新建|清空)(?:这[个些])?(?:画布|节点)|(?:不做|不画|不要画|取消)(?:这个)?站位图/u.test(message)) return false
  if (/选(?:择)?(?:一下)?(?:演员|角色|场景|道具|服装|素材|镜头|资产|剧本|节点|风格|方向|拍摄方案)/u.test(message)) return false
  if (/^(?:按钮|选项)(?:呢|在哪[里儿]?)?[?？!！。]*$/u.test(message.trim())) return true
  return selectionFollowup.test(message) || /(?:只看|只要|只列|仅列|只用|只显示|不想用|不考虑|排除|不要|不用|别用|除了)\s*(?:(?:再)?(?:显示|用|列出|列)|考虑)?\s*(?:[a-z\d][a-z\d_.-]*|[^，。；！？\n]{0,18}(?:模型|平台|供应商|渠道|选项))/iu.test(message)
}

const aliases = (v: Vendor) => [...new Set([v.vendor, v.vendorName, v.vendor.replace(/[-_](?:live|api)$/iu, '')].filter((s): s is string => !!s).map(fold))]
export function resolveShotModelVendors(filter: ShotModelVendorFilter, catalog: readonly Vendor[]): ShotModelVendorFilter {
  const resolve = (values: string[]) => [...new Set(values.flatMap(value => {
    const keys = catalog.filter(v => aliases(v).includes(fold(value))).map(v => v.vendor)
    return keys.length ? keys : [value]
  }))]
  return { ...(filter.includeVendors?.length && { includeVendors: resolve(filter.includeVendors) }), ...(filter.excludeVendors?.length && { excludeVendors: resolve(filter.excludeVendors) }) }
}
function mentionsVendor(clause: string, name: string): boolean {
  let start = clause.indexOf(name)
  while (start >= 0) {
    const before = clause[start - 1] || '', after = clause[start + name.length] || ''
    if (!(/[a-z0-9]/u.test(name[0]) && /[a-z0-9_.-]/u.test(before)) && !(/[a-z0-9]/u.test(name.at(-1)!) && /[a-z0-9_.-]/u.test(after))) return true
    start = clause.indexOf(name, start + name.length)
  }
  return false
}

/** Vendor restrictions only change what the chooser displays. Names come from the current catalog. */
export function shotModelFilterFromMessage(message: string, catalog: readonly Vendor[], previous: ShotModelVendorFilter = {}): ShotModelVendorFilter {
  const body = fold(message)
  if (/不限(?:平台|供应商)|取消(?:平台|供应商)?筛选|(?:所有|全部)(?:平台|供应商)都(?:要|可)/u.test(body)) return {}
  const vendors = new Map(catalog.map(v => [v.vendor, aliases(v)]))
  let include = new Set(previous.includeVendors)
  const exclude = new Set(previous.excludeVendors)
  const command = /(不要|不用|别用|排除|除了|不想用|不考虑|只要|只看|只列(?:出)?|仅列(?:出)?|只用|只显示|仅显示|只保留)(.*?)(?=不要|不用|别用|排除|除了|不想用|不考虑|只要|只看|只列|仅列|只用|只显示|仅显示|只保留|[，,。；;！？!?\n]|$)/gu
  for (const [, action, clause] of body.matchAll(command)) {
    const keys = [...vendors].filter(([, names]) => names.some(name => mentionsVendor(clause, name))).map(([key]) => key)
    if (!keys.length) continue
    if (/^(?:只|仅)/u.test(action)) {
      include = new Set(keys)
      for (const key of keys) exclude.delete(key)
    } else {
      for (const key of keys) { exclude.add(key); include.delete(key) }
    }
  }
  return { ...(include.size && { includeVendors: [...include] }), ...(exclude.size && { excludeVendors: [...exclude] }) }
}
