import { assetText } from './assetText'
import { useState } from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import type { DramaPromptFile } from '../../../electron/shared/drama/promptMarkdown'
import type { DramaLibrary } from './model'
import { exportPromptFile } from './promptFile'

export function PromptFileDelivery({ projectId, library, file }: {
  projectId: string; library: DramaLibrary; file?: DramaPromptFile
}) {
  const [error, setError] = useState('')
  const saved = file && 'relativePath' in file ? file.relativePath : ''
  const issue = file && 'error' in file ? file.error : ''
  async function reveal() {
    setError('')
    try {
      const workspace = getDesktopBridge()?.workspace
      if (!workspace || !(await workspace.revealFile({ projectId, relativePath: saved })).ok) throw new Error(assetText('找不到已保存的文件。'))
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }
  async function download() {
    try { await exportPromptFile(projectId, library); setError('') }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }
  return <div>
    {saved && <button type="button" title={saved} onClick={() => void reveal()}>{assetText('定位资产提示词.md')}</button>}
    {(!saved || error) && <button type="button" onClick={() => void download()}>{assetText('另存资产提示词 MD')}</button>}
    {issue && <p role="alert">{assetText('分析结果已保留，提示词文件尚未保存。')}{issue}</p>}
    {error && <p role="alert">{error}</p>}
  </div>
}
