import { useState } from 'react'
import type { DramaPromptLanguage, DramaPromptText } from '../../../electron/shared/drama/promptLanguage'

export function AssetPromptLanguages({ versions, editing, edit }: {
  versions: DramaPromptText; editing: boolean; edit: () => void
}) {
  const [language, setLanguage] = useState<DramaPromptLanguage>('zh')
  if (versions.kind === 'single') return null
  if (versions.kind === 'ambiguous') return <div className="inspector-language-note" role="status">
    <p>中英文版本的边界不清。请在两段前分别标上“中文：”和“English:”，或只保留要发送的正文。</p>
    {!editing && <button type="button" onClick={edit}>修订原文</button>}
  </div>
  return <div className="inspector-prompt-languages">
    <div role="group" aria-label="查看提示词语言版本">
      <button type="button" aria-pressed={language === 'zh'} onClick={() => setLanguage('zh')}>中文原文</button>
      <button type="button" aria-pressed={language === 'en'} onClick={() => setLanguage('en')}>英文原文</button>
    </div>
    <p lang={language === 'zh' ? 'zh-CN' : 'en'} aria-label="所选版本正文">{versions[language]}</p>
  </div>
}
