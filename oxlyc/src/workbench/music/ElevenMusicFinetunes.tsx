import React from 'react'
import { Modal } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { getDesktopBridge } from '../../desktop/bridge'
import type {
  MusicFinetune, MusicFinetuneIssue, MusicFinetuneRequest, MusicTrainingSelection,
} from '../../../electron/catalog/musicFinetuneContract'
import './elevenMusicFinetunes.css'

const issues: Record<MusicFinetuneIssue, [string, string]> = {
  credentials: ['请先在设置中启用 ElevenLabs 并检查官方接入地址和密钥。', 'Enable ElevenLabs in Settings and check the official URL and API key.'],
  permission: ['账号或密钥没有微调权限，请检查套餐和 Music 权限。', 'Check your plan and Music permissions for this API key.'],
  missing: ['找不到这项微调，请刷新列表。', 'Finetune not found. Refresh the list.'],
  quota: ['额度不足，请在 ElevenLabs 检查余额。', 'Insufficient credits. Check your balance in ElevenLabs.'],
  busy: ['请求过于频繁，请稍后再试。', 'Too many requests. Try again later.'],
  remote: ['无法读取完整数据，请检查网络并刷新。', 'Could not load complete data. Check your connection and refresh.'],
  unknownResult: ['操作结果未确认，可能已计费。请先刷新列表并核对账号，避免重复提交。', 'The result is uncertain and a charge may apply. Refresh the list and check your account before trying again.'],
  stale: ['账号或微调信息已变化，请返回列表刷新后再操作。', 'Account or finetune details changed. Refresh the list and try again.'],
  badInput: ['请检查名称、曲风、标签、训练文件和模型版本。', 'Check the name, genre, tags, tracks and base model.'],
  invalidAudio: ['请选择 1–50 首有效音频，每首 10–600 秒，最大 30 MB。', 'Choose 1–50 audio tracks, 10–600 seconds and up to 30 MB each.'],
  totalDuration: ['总时长超过 250 分钟，请减少训练文件。', 'Total duration exceeds 250 minutes. Choose fewer tracks.'],
  pickAgain: ['文件已变动或上传已提交，请先核对账号，再重新选择文件。', 'Files changed or the upload was submitted. Check your account, then select files again.'],
  copyright: ['版权检查未通过。请核对账号扣费和音频授权。', 'Copyright screening failed. Check your account charges and audio rights.'],
}

type Props = { value: string; disabled: boolean; onChange: (id: string, name: string) => void; modelKey?: string; selectedName?: string }
type Page = { view: 'list' | 'create' } | { view: 'edit' | 'delete'; row: MusicFinetune }
const blank = { name: '', genre: '', tags: '', visibility: 'private' as 'private' | 'workspace' }
const label = (model: string) => model.replace(/^music_v/, 'Music v').replace('_', '.')

export function ElevenMusicFinetunes({ value, onChange, disabled, selectedName, modelKey = 'music_v2_5' }: Props) {
  const { i18n } = useTranslation()
  const tr = (zh: string, en: string) => i18n.language?.startsWith('en') ? en : zh
  const [opened, setOpened] = React.useState(false)
  const [page, setPage] = React.useState<Page>({ view: 'list' })
  const [rows, setRows] = React.useState<MusicFinetune[]>([])
  const [search, setSearch] = React.useState('')
  const [owner, setOwner] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const [error, setError] = React.useState('')
  const [notice, setNotice] = React.useState('')
  const [form, setForm] = React.useState(blank)
  const [selection, setSelection] = React.useState<MusicTrainingSelection>()
  const [consent, setConsent] = React.useState(false)
  const active = React.useRef(false)
  const previousTags = page.view === 'edit' ? page.row.tags : undefined
  const untouched = previousTags && form.tags === previousTags.join(', ')
  const tags = untouched ? previousTags : form.tags.split(/[,，]/).map(tag => tag.trim()).filter(Boolean)
  const tooManyTags = page.view === 'edit' && !untouched && tags.length > 5
  const valid = [...form.name.trim()].length >= 5 && [...form.name.trim()].length <= 200 && !!form.genre.trim() && !tooManyTags
  const current = rows.find(row => row.id === value)
  const shown = rows.filter(row => (!owner || owner === row.owner) &&
    [row.id, row.name, row.genre, ...row.tags].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const creating = page.view === 'create'
  const blocked = !!busy || disabled

  function show(next: Page) {
    setPage(next)
    setError('')
    setNotice('')
    setConsent(false)
    setSelection(undefined)
    if (next.view === 'edit') {
      const { name, genre, visibility, tags } = next.row
      setForm({ name, genre, visibility: visibility === 'workspace' ? 'workspace' : 'private', tags: tags.join(', ') })
    } else setForm(blank)
  }

  async function execute(request: MusicFinetuneRequest) {
    if (active.current || disabled) return
    const invoke = getDesktopBridge()?.music?.musicFinetunes
    if (!invoke) { setError(tr('请更新并重启桌面软件后使用音乐微调。', 'Update and restart the desktop app for Music Finetunes.')); return }
    active.current = true
    setBusy(request.action)
    setError('')
    setNotice('')
    try {
      const result = await invoke(request)
      if (request.action === 'create') { setConsent(false); setSelection(undefined) }
      if (!result.ok) {
        setError([result.track, tr(...issues[result.issue])].filter(Boolean).join(' · '))
        return
      }
      if (request.action === 'pick') {
        if (result.selection) { setSelection(result.selection); setConsent(false) }
        return
      }
      if (request.action === 'list') { setRows(result.rows); return }
      if (request.action === 'get') {
        setRows(prev => [result.rows[0], ...prev.filter(row => row.id !== request.id)])
        return
      }
      show({ view: 'list' })
      setSearch('')
      setOwner('')
      if (request.action === 'delete') {
        setRows(prev => prev.filter(row => row.id !== request.previous.id))
        if (value === request.previous.id) onChange('', '')
        setNotice(tr('已从 ElevenLabs 删除微调。', 'Deleted from ElevenLabs.'))
      } else {
        setRows(prev => [result.rows[0], ...prev.filter(row => row.id !== result.rows[0].id)])
        if (request.action === 'update' && result.rows[0].id === value) onChange(value, result.rows[0].name)
        setNotice(request.action === 'create'
          ? tr('训练请求已提交。可关闭窗口，稍后刷新进度。完成后再选择使用。', 'Training submitted. You can close this window and refresh later. Select it once ready.')
          : tr('已保存修改。', 'Changes saved.'))
      }
    } catch {
      setError(tr(...issues[['create', 'delete', 'update'].includes(request.action) ? 'unknownResult' : 'remote']))
    } finally { active.current = false; setBusy('') }
  }

  const status = (row: MusicFinetune) => {
    if (row.failure) return {
      audio_processing_failed: tr('音频处理失败', 'Audio processing failed'),
      copyright_violation: tr('版权检查未通过', 'Copyright check failed'),
      training_failed: tr('训练失败', 'Training failed'),
    }[row.failure]
    return {
      pending: tr('排队中', 'Queued'), in_progress: tr('训练中 ', 'Training ') + Math.round(row.progress * 100) + '%',
      completed: tr('已就绪', 'Ready'), blocked: tr('已停用', 'Blocked'), failed: tr('失败', 'Failed'),
    }[row.status]
  }
  const ownerName = { self: tr('我的', 'Mine'), workspace: tr('团队', 'Team'), elevenlabs: tr('官方精选', 'Curated') }
  function save() {
    const fields = { ...form, tags }
    if (creating && selection && consent) void execute({ action: 'create', confirmed: true, fields, token: selection.token, model: modelKey })
    if (page.view === 'edit') void execute({ action: 'update', confirmed: true, fields, previous: page.row })
  }
  function open() {
    setOpened(true)
    show({ view: 'list' })
    setSearch('')
    setOwner('')
    setRows([])
    void execute({ action: 'list' })
  }
  const close = () => { if (!active.current) { setOpened(false); show({ view: 'list' }) } }

  return <>
    <div className="emf-picker">
      <button type="button" disabled={disabled} onClick={open}>
        <span>{tr('音乐微调', 'Music finetune')}</span>
        <strong title={value}>{value ? current?.name || selectedName || value : tr('选择或训练风格', 'Select or train a style')}</strong>
      </button>
      {value && <button type="button" disabled={disabled} onClick={() => onChange('', '')}>{tr('清除', 'Clear')}</button>}
    </div>
    <Modal opened={opened} onClose={close} size="lg" centered title={tr('音乐微调', 'Music finetunes') + ' · ' + label(modelKey)}
      closeOnEscape={!busy} closeOnClickOutside={!busy && page.view === 'list'} withCloseButton={!busy}>
      <div className="emf-manager" onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} onWheel={e => e.stopPropagation()}>
        {page.view === 'list' && <>
          <p>{tr('选择与当前版本匹配的风格。可用范围取决于 ElevenLabs 账号和密钥权限。', 'Choose a style trained on this model. Access depends on your ElevenLabs account and key permissions.')}</p>
          <div className="emf-line">
            <input type="search" value={search} aria-label={tr('搜索风格', 'Search styles')} placeholder={tr('搜索名称、曲风或标签', 'Name, genre or tag')} onChange={e => setSearch(e.target.value)} />
            <select value={owner} onChange={e => setOwner(e.target.value)} aria-label={tr('来源', 'Source')}>
              <option value="">{tr('全部来源', 'All sources')}</option>
              {Object.entries(ownerName).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
            </select>
            <button type="button" disabled={blocked} onClick={() => void execute({ action: 'list' })}>{tr('刷新', 'Refresh')}</button>
            <button type="button" className="emf-primary" disabled={blocked} onClick={() => show({ view: 'create' })}>{tr('训练新风格', 'Train a style')}</button>
          </div>
          {value && !current && !busy && <div className="emf-line">
            <span>{tr('列表中未找到已选微调', 'Selected finetune missing')} · {value}</span>
            <button type="button" disabled={blocked} onClick={() => void execute({ action: 'get', id: value })}>{tr('查询状态', 'Check status')}</button>
          </div>}
          <div className="emf-catalog">
            {!busy && !error && !shown.length && <p>{tr('没有符合条件的风格。', 'No matching styles.')}</p>}
            {shown.map(row => <article key={row.id} data-selected={row.id === value}>
              <div className="emf-info">
                <strong>{row.name}</strong>
                <span>{[ownerName[row.owner], row.owner === 'self' && (row.visibility === 'private' ? tr('仅自己', 'Private') : tr('已共享', 'Shared')), label(row.model), status(row)].filter(Boolean).join(' · ')}</span>
                <span>{[row.genre, ...row.tags].filter(Boolean).join(' · ')}</span>
              </div>
              <div className="emf-line">
                {row.owner === 'self' && row.visibility !== 'public' && <>
                  <button type="button" disabled={blocked} onClick={() => show({ view: 'edit', row })}>{tr('编辑', 'Edit')}</button>
                  <button type="button" className="emf-danger" disabled={blocked} onClick={() => show({ view: 'delete', row })}>{tr('删除', 'Delete')}</button>
                </>}
                {row.status === 'completed'
                  ? <button type="button" className="emf-primary" disabled={blocked || row.model !== modelKey || row.id === value}
                      onClick={() => { onChange(row.id, row.name); close() }}>
                      {row.model !== modelKey ? tr('版本不匹配', 'Different model') : row.id === value ? tr('已选', 'Selected') : tr('使用', 'Use')}
                    </button>
                  : <button type="button" disabled={blocked} onClick={() => void execute({ action: 'get', id: row.id })}>{tr('查询状态', 'Check status')}</button>}
              </div>
            </article>)}
          </div>
        </>}
        {page.view === 'delete' && <>
          <strong>{page.row.name}</strong>
          <p className="emf-danger">{tr('将从 ElevenLabs 账号永久删除此微调。其他节点和团队成员可能无法继续使用它。', 'This permanently deletes the finetune from ElevenLabs. Other nodes and teammates may lose access.')}</p>
          <div className="emf-line emf-end">
            <button type="button" disabled={!!busy} onClick={() => show({ view: 'list' })}>{tr('取消', 'Cancel')}</button>
            <button type="button" disabled={blocked} className="emf-danger" onClick={() => void execute({ action: 'delete', confirmed: true, previous: page.row })}>{tr('确认永久删除', 'Delete permanently')}</button>
          </div>
        </>}
        {(creating || page.view === 'edit') && <>
          <strong>{creating ? tr('用自己的音乐训练风格', 'Train on your own music') : tr('编辑风格', 'Edit style')}</strong>
          <div className="emf-fields">
            <label>{tr('名称（5–200 字）', 'Name (5–200 characters)')}<input disabled={blocked} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
            <label>{tr('主要曲风', 'Primary genre')}<input disabled={blocked} value={form.genre} onChange={e => setForm({ ...form, genre: e.target.value })} /></label>
            <label>{creating ? tr('标签（逗号分隔）', 'Tags (comma-separated)') : tr('标签（修改时最多 5 个）', 'Tags (up to 5 when edited)')}<input disabled={blocked} value={form.tags} onChange={e => setForm({ ...form, tags: e.target.value })} /></label>
            <label>{tr('可见范围', 'Visibility')}<select disabled={blocked} value={form.visibility} onChange={e => setForm({ ...form, visibility: e.target.value === 'workspace' ? 'workspace' : 'private' })}>
              <option value="private">{tr('仅自己', 'Private')}</option>
              <option value="workspace">{tr('共享给工作区', 'Share with workspace')}</option>
            </select></label>
          </div>
          {tooManyTags && <p role="alert">{tr('请保留最多 5 个标签。', 'Keep up to 5 tags.')}</p>}
          {creating && <>
            <div className="emf-training">
              <div className="emf-line">
                <button type="button" disabled={blocked} onClick={() => void execute({ action: 'pick' })}>{selection ? tr('重新选择音乐', 'Replace tracks') : tr('选择本地音乐', 'Choose local tracks')}</button>
                {selection && <strong>{selection.tracks.length} {tr('首', 'tracks')} · {Math.ceil(selection.tracks.reduce((sum, track) => sum + track.seconds, 0))} {tr('秒', 's')}</strong>}
              </div>
              <p>{tr('1–50 首，每首 10–600 秒、最大 30 MB，总时长最多 250 分钟。', '1–50 tracks, 10–600 seconds and up to 30 MB each. Total up to 250 minutes.')}</p>
              {selection && <ul>{selection.tracks.map((track, i) => <li key={i}>{track.name} · {track.seconds.toFixed(1)} {tr('秒', 's')}</li>)}</ul>}
            </div>
            <p>{tr('训练会消耗额度。版权检查未通过也可能扣费。除获官方批准的企业账号外，请勿上传受版权保护的音乐。', 'Training costs credits, even if copyright screening fails. Only approved enterprise accounts may upload copyrighted music.')}</p>
            <label className="emf-consent"><input type="checkbox" checked={consent} disabled={blocked || !selection} onChange={e => setConsent(e.target.checked)} />
              {tr('我完全拥有并控制这些音频，同意上传至 ElevenLabs 并付费训练。', 'I fully own and control these tracks and consent to uploading them to ElevenLabs for paid training.')}
            </label>
          </>}
        </>}
        <div className="emf-footer">
          {busy && <p role="status">{busy === 'create' ? tr('正在上传并提交训练，请勿重复操作…', 'Uploading and submitting training…') : busy === 'pick' ? tr('正在检查音频…', 'Checking tracks…') : tr('正在处理…', 'Working…')}</p>}
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          <div className="emf-line">
            <a href="https://elevenlabs.io/docs/eleven-creative/products/music/finetunes" target="_blank" rel="noreferrer">{tr('训练与版权要求', 'Training and copyright')}</a>
            {(creating || page.view === 'edit') && <>
              <button type="button" disabled={!!busy} onClick={() => show({ view: 'list' })}>{tr('返回列表', 'Back to list')}</button>
              <button type="button" className="emf-primary" disabled={blocked || !valid || (creating && (!consent || !selection))} onClick={save}>{creating ? tr('上传并开始训练', 'Upload and train') : tr('保存修改', 'Save changes')}</button>
            </>}
          </div>
        </div>
      </div>
    </Modal>
  </>
}
