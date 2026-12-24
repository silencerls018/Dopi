import React from 'react'
import { getDesktopBridge } from '../../../desktop/bridge'
import { emptySection, type Arrangement, type MusicSection } from '../../../../electron/catalog/elevenMusicArrangement'
import { record } from '../../../../electron/catalog/elevenLabsSchema'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

export type Tr = (zh: string, en: string) => string
export type Change = (patch: Record<string, unknown>) => void
export function MusicDuration({
  value,
  onChange,
  label,
  max = 600,
}: {
  value: number
  onChange: (n: number) => void
  label: string
  max?: number
}) {
  return (
    <label className="em-field">
      {label}
      <input
        type="number"
        min={3}
        max={max}
        step={0.001}
        value={value ? value / 1000 : ''}
        onChange={(e) => onChange(Math.round(Number(e.target.value) * 1000))}
      />
    </label>
  )
}
export function ContextPicker({ value, change, tr }: { value: string; change: (v: string) => void; tr: Tr }) {
  return (
    <label className="em-field">
      {tr('段落衔接', 'Continuity')}
      <select value={value} onChange={(e) => change(e.target.value)}>
        <option value="high">{tr('紧密', 'Close')}</option>
        <option value="medium">{tr('均衡', 'Balanced')}</option>
        <option value="low">{tr('自由', 'Free')}</option>
      </select>
    </label>
  )
}
export function StrengthPicker({ value, change, tr }: { value: string; change: (v: string) => void; tr: Tr }) {
  return (
    <label className="em-field">
      {tr('参考强度', 'Influence')}
      <select value={value} onChange={(e) => change(e.target.value)}>
        <option value="low">{tr('弱', 'Low')}</option>
        <option value="medium">{tr('中', 'Medium')}</option>
        <option value="high">{tr('强', 'High')}</option>
        <option value="xhigh">{tr('很强', 'Very high')}</option>
      </select>
    </label>
  )
}
function StoredSongPicker({ tr, select }: { tr: Tr; select: (id: string, ms: number) => void }) {
  const nodes = useGenerationCanvasStore((s) => s.nodes)
  const songs = nodes.flatMap((node) => {
    const result = record(node.result?.raw)
    if (typeof result.songId !== 'string' || (result.elevenLabsMode !== 'extract_music' && !result.storedForEditing))
      return []
    const title = String(
      record(record(result.musicDetails).song_metadata).title || node.title || node.result?.assetName || result.songId,
    )
    return [
      { node: node.id, id: result.songId, title, ms: Math.floor(Number(node.result?.durationSeconds || 0) * 1000) },
    ]
  })
  if (!songs.length) return null
  return (
    <label className="em-field">
      {tr('从画布选择已存原曲', 'Choose a stored track on this canvas')}
      <select
        value=""
        onChange={(e) => {
          const song = songs.find((s) => s.node === e.target.value)
          if (song) select(song.id, song.ms)
        }}
      >
        <option value="">{tr('选择曲目并填入编号', 'Choose a song to fill the ID')}</option>
        {songs.map((s) => (
          <option key={s.node} value={s.node}>
            {s.title} · {s.id.slice(-6)}
          </option>
        ))}
      </select>
    </label>
  )
}

export function ElevenArrangementEditor({
  node,
  draft,
  change,
  tr,
  model,
  onHold,
}: {
  node: GenerationCanvasNode
  draft: Arrangement
  change: Change
  tr: Tr
  model: string
  onHold: (reason: string) => void
}) {
  const meta = node.meta || {}
  const [active, select] = React.useState(0)
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState('')
  const [suggestion, show] = React.useState<Arrangement>()
  const hold = pending || suggestion ? tr('请先确认或放弃 AI 方案。', 'Review or discard the draft first.') : ''
  React.useEffect(() => {
    onHold(hold)
    return () => onHold('')
  }, [hold, onHold])
  const { sections } = draft
  const index = Math.min(active, sections.length - 1),
    section = sections[index]
  const instruction = String(meta.music_plan_prompt ?? node.prompt ?? '')
  const set = (next: Partial<Arrangement>) => change({ music_arrangement: { ...draft, ...next } })
  const edit = (patch: Partial<MusicSection>) =>
    set({ sections: sections.map((s, i) => (i === index ? { ...s, ...patch } : s)) })
  function move(to: number) {
    const next = sections.slice()
    next.splice(index, 1)
    next.splice(to, 0, section)
    set({ sections: next })
    select(to)
  }
  async function plan(revise: boolean) {
    if (pending) return
    setPending(true)
    setError('')
    show(undefined)
    try {
      const compose = getDesktopBridge()?.music?.composePlan
      if (!compose) throw new Error(tr('请重启桌面软件以使用编曲方案。', 'Restart the desktop app to use the planner.'))
      const result = await compose({
        model,
        prompt: instruction,
        duration: Number(meta.music_plan_length) || undefined,
        privateMode: meta.music_private === true,
        source: revise ? draft : undefined,
      })
      const latest = useGenerationCanvasStore.getState().nodes.find((n) => n.id === node.id)
      if (latest?.meta?.modelKey === model && record(latest.meta.archetype).modeId === 'arrange_music') show(result)
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method .*?: Error: /, ''))
    } finally {
      setPending(false)
    }
  }
  const total = (rows: MusicSection[]) => Number((rows.reduce((sum, s) => sum + s.duration_ms, 0) / 1000).toFixed(3))
  const duration = tr('时长（秒）', 'Duration (s)')
  const sep = tr('逗号分隔', 'Comma-separated')
  const ref = section?.keep || section?.condition
  return (
    <div className="em-stack">
      <details className="em-fold">
        <summary>
          {tr('用 AI 拟定或修改方案', 'Draft or revise with AI')}
          <span>{tr('不扣点数', 'No credits')}</span>
        </summary>
        <div className="em-stack">
          <label className="em-field">
            {tr('编曲要求', 'Brief')}
            <textarea
              rows={3}
              maxLength={4100}
              disabled={pending}
              placeholder={tr(
                '例如，前奏用钢琴，副歌加入弦乐和女声',
                'Piano intro, strings and female vocals in the chorus',
              )}
              value={instruction}
              onChange={(e) => change({ music_plan_prompt: e.target.value })}
            />
          </label>
          <label className="em-field">
            {tr('目标秒数，留空由模型决定', 'Target seconds, leave blank for auto')}
            <input
              type="number"
              min={3}
              max={600}
              step={0.001}
              disabled={pending}
              value={Number(meta.music_plan_length) / 1000 || ''}
              onChange={(e) => change({ music_plan_length: Math.round(Number(e.target.value) * 1000) })}
            />
          </label>
          <div className="em-row">
            <button
              className="em-button"
              type="button"
              disabled={pending || !instruction.trim()}
              onClick={() => void plan(false)}
            >
              {tr('拟定新方案', 'Draft plan')}
            </button>
            <button
              className="em-button"
              type="button"
              disabled={pending || !instruction.trim()}
              onClick={() => void plan(true)}
            >
              {tr('修改当前方案', 'Revise current')}
            </button>
          </div>
          {pending && <p role="status">{tr('正在拟定方案…', 'Planning…')}</p>}
          {error && <p role="alert">{error}</p>}
          {suggestion && (
            <div className="em-stack em-preview">
              <strong>
                {tr('新方案预览', 'Preview')} · {total(suggestion.sections)} {tr('秒', 's')}
              </strong>
              {suggestion.styles && <p>{suggestion.styles}</p>}
              <div className="em-scroll">
                {suggestion.sections.map((s, i) => (
                  <p key={i}>
                    {i + 1}. {s.name} · {s.duration_ms / 1000} {tr('秒', 's')} · {s.styles} {s.lyrics}
                  </p>
                ))}
              </div>
              <div className="em-row">
                <button
                  type="button"
                  className="em-button"
                  onClick={() => {
                    set(suggestion)
                    select(0)
                    show(undefined)
                  }}
                >
                  {tr('替换当前方案', 'Replace current')}
                </button>
                <button type="button" onClick={() => show(undefined)}>
                  {tr('放弃', 'Discard')}
                </button>
              </div>
            </div>
          )}
          <p>
            {tr(
              '这里只生成方案。确认段落后，再点下方的生成配乐。',
              'Only drafts the plan. Review the sections before generating audio.',
            )}
          </p>
        </div>
      </details>
      <div className="em-pair">
        <label className="em-field">
          {tr('全曲风格', 'Overall style')}
          <input value={draft.styles} placeholder={sep} onChange={(e) => set({ styles: e.target.value })} />
        </label>
        <label className="em-field">
          {tr('全曲排除', 'Avoid throughout')}
          <input value={draft.avoid} placeholder={sep} onChange={(e) => set({ avoid: e.target.value })} />
        </label>
      </div>
      <div className="em-row em-between">
        <strong>
          {sections.length} / 30 {tr('段', 'sections')} · {total(sections)} {tr('秒', 's')}
        </strong>
        <button
          className="em-button"
          type="button"
          disabled={sections.length >= 30}
          onClick={() => {
            set({ sections: [...sections, emptySection('Verse')] })
            select(sections.length)
          }}
        >
          ＋ {tr('添加段落', 'Add section')}
        </button>
      </div>
      <div className="em-strip" role="group" aria-label={tr('段落顺序', 'Section order')}>
        {sections.map((s, i) => (
          <button
            type="button"
            key={i}
            aria-pressed={index === i}
            onClick={() => select(i)}
            ref={(el) => {
              if (el && index === i && el.parentElement) {
                const rail = el.parentElement,
                  left = el.offsetLeft
                if (left < rail.scrollLeft || left + el.offsetWidth > rail.scrollLeft + rail.clientWidth)
                  rail.scrollLeft = left
              }
            }}
          >
            <b>
              {i + 1} · {s.keep ? tr('原曲', 'Original') : s.name || tr('未命名', 'Untitled')}
            </b>
            {s.duration_ms / 1000} {tr('秒', 's')}
          </button>
        ))}
      </div>
      {section && (
        <div className="em-edit em-stack">
          <div className="em-row em-between">
            <strong>
              {tr('第 ', 'Section ')}
              {index + 1}
              {tr(' 段', '')}
            </strong>
            <div className="em-row em-tools">
              <button type="button" onClick={() => move(index - 1)} disabled={!index}>
                {tr('前移', 'Earlier')}
              </button>
              <button type="button" onClick={() => move(index + 1)} disabled={index === sections.length - 1}>
                {tr('后移', 'Later')}
              </button>
              <button
                type="button"
                disabled={sections.length >= 30}
                onClick={() => {
                  const rows = sections.slice()
                  rows.splice(index + 1, 0, { ...section })
                  set({ sections: rows })
                  select(index + 1)
                }}
              >
                {tr('复制', 'Copy')}
              </button>
              <button
                type="button"
                disabled={sections.length <= 1}
                onClick={() => {
                  set({ sections: sections.filter((_, i) => i !== index) })
                  select(Math.max(0, index - 1))
                }}
              >
                {tr('删除', 'Delete')}
              </button>
            </div>
          </div>
          {!section.keep && (
            <>
              <div className="em-pair">
                <label className="em-field">
                  {tr('段落名称', 'Section name')}
                  <input
                    maxLength={100}
                    placeholder={tr('主歌 / 副歌', 'Verse / Chorus')}
                    value={section.name}
                    onChange={(e) => edit({ name: e.target.value })}
                  />
                </label>
                <MusicDuration
                  label={duration}
                  value={section.duration_ms}
                  max={120}
                  onChange={(duration_ms) => edit({ duration_ms })}
                />
              </div>
              <label className="em-field">
                {tr('歌词或演奏指令', 'Lyrics or performance directions')}
                <textarea
                  rows={3}
                  placeholder={tr(
                    '每句一行，可留空。纯音乐可写 [Instrumental]',
                    'One line at a time, or [Instrumental]',
                  )}
                  value={section.lyrics}
                  onChange={(e) => edit({ lyrics: e.target.value })}
                />
              </label>
              <div className="em-pair">
                <label className="em-field">
                  {tr('本段风格', 'Style')}
                  <input value={section.styles} placeholder={sep} onChange={(e) => edit({ styles: e.target.value })} />
                </label>
                <label className="em-field">
                  {tr('本段排除', 'Avoid')}
                  <input value={section.avoid} placeholder={sep} onChange={(e) => edit({ avoid: e.target.value })} />
                </label>
              </div>
            </>
          )}
          {section.source && (
            <div className="em-row">
              {tr('沿用 v1 原曲片段', 'Using v1 source')} · {section.source.song_id}
              <button type="button" className="em-button" onClick={() => edit({ source: undefined })}>
                {tr('移除引用', 'Remove source')}
              </button>
            </div>
          )}
          {model !== 'music_v1' && (
            <div className="em-pair">
              {!section.keep && (
                <ContextPicker value={section.context} change={(context) => edit({ context })} tr={tr} />
              )}
              <label className="em-field">
                {tr('原曲素材', 'Source audio')}
                <select
                  value={section.keep ? 'keep' : section.condition ? 'condition' : 'none'}
                  onChange={(e) => {
                    const next = ref || {
                      song_id: '',
                      range: { start_ms: 0, end_ms: Math.min(section.duration_ms, 30000) },
                    }
                    edit({
                      keep: e.target.value === 'keep' ? next : undefined,
                      condition: e.target.value === 'condition' ? next : undefined,
                      duration_ms:
                        e.target.value === 'keep'
                          ? next.range.end_ms - next.range.start_ms
                          : Math.max(3000, Math.min(section.duration_ms, 120000)),
                    })
                  }}
                >
                  <option value="none">{tr('新编', 'New')}</option>
                  <option value="keep">{tr('保留原片段', 'Keep slice')}</option>
                  <option value="condition">{tr('参考原片段', 'Use as reference')}</option>
                </select>
              </label>
            </div>
          )}
          {ref && (
            <>
              <StoredSongPicker
                tr={tr}
                select={(song_id, ms) => {
                  const end_ms = Math.min(
                    ms || section.duration_ms,
                    section.keep ? 600000 : 30000,
                    section.duration_ms || 30000,
                  )
                  edit({
                    [section.keep ? 'keep' : 'condition']: { song_id, range: { start_ms: 0, end_ms } },
                    ...(section.keep ? { duration_ms: end_ms } : {}),
                  })
                }}
              />
              <label className="em-field">
                {tr('原曲编号，可从提取编曲结果复制', 'Song ID from an uploaded track')}
                <input
                  value={ref.song_id}
                  maxLength={100}
                  onChange={(e) =>
                    edit({ [section.keep ? 'keep' : 'condition']: { ...ref, song_id: e.target.value.trim() } })
                  }
                />
              </label>
              <div className="em-pair">
                {(['start_ms', 'end_ms'] as const).map((k) => (
                  <label key={k} className="em-field">
                    {k === 'start_ms' ? tr('开始（秒）', 'Start (s)') : tr('结束（秒）', 'End (s)')}
                    <input
                      type="number"
                      step={0.001}
                      min={0}
                      value={ref.range[k] / 1000}
                      onChange={(e) => {
                        const range = { ...ref.range, [k]: Math.round(Number(e.target.value) * 1000) }
                        edit({
                          [section.keep ? 'keep' : 'condition']: { ...ref, range },
                          ...(section.keep ? { duration_ms: range.end_ms - range.start_ms } : {}),
                        })
                      }}
                    />
                  </label>
                ))}
              </div>
              {section.condition && (
                <StrengthPicker
                  tr={tr}
                  value={section.strength || 'medium'}
                  change={(strength) => edit({ strength })}
                />
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
