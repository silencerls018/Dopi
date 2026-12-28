import { assetText } from './assetText'
import type { DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'

export function ImagePromptLanguageField({ value, onChange, disabled }: {
  value?: DramaPromptLanguage
  onChange: (language: DramaPromptLanguage) => void
  disabled?: boolean
}) {
  return <label className="drama-image-language-setting">
    <span>{assetText('项目生图语言')}</span>
    <select aria-label={assetText('项目生图语言')} value={value ?? 'en'} disabled={disabled}
      onChange={e => onChange(e.target.value === 'zh' ? 'zh' : 'en')}>
      <option value="en">{assetText('英文')}</option><option value="zh">{assetText('中文')}</option>
    </select>
    <small>{assetText('双语提示词发送所选版本，单语提示词沿用原文。')}</small>
  </label>
}
