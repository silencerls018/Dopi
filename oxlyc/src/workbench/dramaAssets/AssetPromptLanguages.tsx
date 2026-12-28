import { assetText } from './assetText'
import { useState } from 'react'
import { PromptTextActions } from './PromptTextActions'
import { dramaPromptReadingVersions, type DramaPromptLanguage, type DramaPromptText } from '../../../electron/shared/drama/promptLanguage'

export function PromptLanguageButtons({ language, onChange }: {
  language: DramaPromptLanguage; onChange: (value: DramaPromptLanguage) => void
}) {
  return <div role="group" aria-label={assetText('查看提示词语言版本')}>
    <button type="button" aria-pressed={language === 'zh'} onClick={() => onChange('zh')}>{assetText('中文原文')}</button>
    <button type="button" aria-pressed={language === 'en'} onClick={() => onChange('en')}>{assetText('英文原文')}</button>
  </div>
}

export function AssetPromptLanguages({ versions, editing, edit }: {
  versions: DramaPromptText; editing: boolean; edit: () => void
}) {
  const [language, setLanguage] = useState<DramaPromptLanguage>('zh')
  const reading = dramaPromptReadingVersions(versions)
  if (reading.kind === 'single') return null
  if (reading.kind === 'ambiguous') return <div className="inspector-language-note" role="status">
    {!editing && <><div className="drama-writing-field-heading"><strong>{assetText('提示词原文')}</strong>
      <PromptTextActions label={assetText('提示词原文')} text={reading.text} /></div><p>{reading.text}</p></>}
    <p>{assetText('中英文版本的边界不清。请在两段前分别标上“中文：”和“English:”，或只保留要发送的正文。')}</p>
    {!editing && <button type="button" onClick={edit}>{assetText('修订原文')}</button>}
  </div>
  return <div className="inspector-prompt-languages">
    <PromptLanguageButtons language={language} onChange={setLanguage} />
    <div className="drama-writing-field-heading"><PromptTextActions label={language === 'zh' ? assetText('中文提示词') : assetText('英文提示词')} text={reading[language]} /></div>
    <p lang={language === 'zh' ? 'zh-CN' : 'en'} aria-label={assetText('所选版本正文')}>{reading[language]}</p>
    {versions.kind !== 'pair' && <div className="inspector-language-note">
      <p>{assetText('两段原文按语言展示。要指定生图语言，请给两段分别标上“中文：”和“English:”。')}</p>
      {!editing && <button type="button" onClick={edit}>{assetText('修订原文')}</button>}
    </div>}
  </div>
}
