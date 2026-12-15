import { afterEach, expect, it } from 'vitest'
import { parseTapnowDetail, tapnowArchetype, tapnowModelKey } from '../../electron/catalog/tapnowSchema'
import { sourceText, translateUiSourceText } from '../../electron/i18n/uiText'
import { getAppLocale, setAppLocale } from './index'
import { translateModelDisplayText } from './modelDisplayText'

const original = getAppLocale()
afterEach(() => setAppLocale(original))

it('changes the displayed language without rewriting TapNow model or account metadata', () => {
  setAppLocale('en')
  const model = parseTapnowDetail({
    name: 'Example', kind: 'video', tools: ['create_video'], modes: ['first_last_frame'],
    mode_details: { first_last_frame: { images: { max: 2 }, parameters: { resolution: { values: ['720p', '1080p'] } } } },
  }, { prompt: {}, model: {}, mode: { enum: ['first_last_frame'] }, resolution: {}, image_ids: {} }, true)!
  const cached = JSON.stringify(model)
  const mode = tapnowArchetype(tapnowModelKey(model), { tapnowModel: model })!.modes[0]
  const message = sourceText('tapnowHiddenModels', { count: 3 })
  const controls = () => [mode.vendorTerm, ...mode.slots.map(slot => slot.label), mode.params[0].label].map(translateModelDisplayText)
  expect(controls()).toEqual(['First and last frames', 'First frame', 'Last frame', 'Resolution'])
  expect(translateModelDisplayText(mode.hint)).toContain('Tapies')
  expect(translateUiSourceText(message)).toContain('unsupported settings')
  expect(translateUiSourceText(message)).toContain('3')
  setAppLocale('zh-CN')
  expect(controls()).toEqual(['首尾帧', '首帧', '尾帧', '分辨率'])
  expect(translateModelDisplayText(mode.hint)).toContain('预计积分')
  expect(translateUiSourceText(message)).toBe('有 3 个模型缺少兼容的参数，已暂时隐藏。')
  expect(JSON.stringify(model)).toEqual(cached)
})
