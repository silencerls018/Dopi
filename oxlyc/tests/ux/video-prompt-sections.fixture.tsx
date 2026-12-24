import React from 'react'
import { createRoot } from 'react-dom/client'
import { EditorContent, type Editor } from '@tiptap/react'
import '../../src/styles/index.css'
import '../../src/workbench/workbench.css'
import i18n from '../../src/i18n'
import PromptEditor from '../../src/workbench/assets/PromptEditor'
import { encodeMention } from '../../src/workbench/assets/promptMentions'
import { useOxlycRichTextEditor } from '../../src/workbench/common/useOxlycRichTextEditor'
import { archivedPromptTextToContent, archivedPromptContentToText } from '../../src/workbench/creation/archivedPromptEditorContent'
import template from '../../resources/film-crew-profiles-v2/profiles/cinematographer/skills/cinematography/references/prompt-template-body.md?raw'
import { videoPromptHeadingHighlightPluginKey } from '../../src/workbench/common/videoPromptHeadingHighlight'
import { VIDEO_PROMPT_SECTION_STORAGE_KEY } from '../../src/workbench/common/videoPromptSectionPreference'
import { VideoPromptSectionsSection } from '../../src/workbench/settings/VideoPromptSectionsSection'

const body = template.replace(/\r\n/g, '\n')
const prompt = body.slice(body.indexOf('\n开场接戏\n') + 1).trimEnd().replace('\n收尾接戏', [
  '', '镜头02｜3–8秒', '- 表演：', '3–8秒　林岚抬眼望向门口。', '- 画面：', '保持人物面部清晰。', '- 声光：', '窗外雨声渐停。', '', '收尾接戏',
].join('\n'))
const source = prompt.replace('@林岚', encodeMention('data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E'))
const probe = { source, value: source, updates: 0, editor: null as Editor | null, archive: null as Editor | null,
  key: videoPromptHeadingHighlightPluginKey, storageKey: VIDEO_PROMPT_SECTION_STORAGE_KEY, locale: (value: string) => i18n.changeLanguage(value) }
Object.assign(window, { videoPromptProbe: probe })
void i18n.changeLanguage('zh-CN')
export function Fixture() {
  const [value, setValue] = React.useState(source)
  const [archiveValue, setArchiveValue] = React.useState(prompt)
  const content = React.useMemo(() => archiveValue === prompt
    ? { type: 'doc', content: [{ type: 'codeBlock', content: [{ type: 'text', text: archiveValue }] }] }
    : archivedPromptTextToContent(archiveValue), [archiveValue])
  const { editor } = useOxlycRichTextEditor({ content, highlightVideoPromptHeadings: true,
    onChange: json => setArchiveValue(archivedPromptContentToText(json)) })
  probe.archive = editor
  return <main className="workbench-shell" style={{ padding: 24, background: 'var(--oxlyc-bg)', height: '100vh', overflow: 'auto' }}>
    <h1>视频提示词 · 编辑器验证</h1>
    <details data-testid="section-settings" style={{ maxWidth: 860 }}><summary>显示设置</summary><VideoPromptSectionsSection /></details>
    <div data-testid="generation" style={{ maxWidth: 740, padding: 24, margin: '16px 0', background: 'var(--oxlyc-paper)', borderRadius: 14 }}>
      <PromptEditor value={value} onReady={current => { probe.editor = current }} onChange={next => { setValue(next); probe.value = next; probe.updates++ }} />
    </div>
    <div data-testid="archive" className="creation-prompt-viewer__editor" style={{ maxWidth: 740, background: 'var(--oxlyc-paper)' }}>
      <EditorContent editor={editor} />
    </div>
  </main>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
