import React from 'react'
import { IconAdjustmentsHorizontal, IconChevronDown, IconInfoCircle, IconListDetails, IconMovie, IconMusic, IconPencil, IconTypography, IconWaveSine } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { uiText } from '../../../../electron/i18n/uiText'
import { elevenLabsArchetype, record } from '../../../../electron/catalog/elevenLabsSchema'
import { blankArrangement, type Arrangement } from '../../../../electron/catalog/elevenMusicArrangement'
import { MEDIA_FORMATS, MUSIC_FORMATS, supportsEditing } from '../../../../electron/catalog/elevenMusicOptions'
import { ElevenMusicFinetunes } from '../../music/ElevenMusicFinetunes'
import { ElevenConnectionBadge } from '../../music/ElevenConnectionPanel'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore as canvas } from '../store/generationCanvasStore'
import { applyArchetypeModeSwitch } from './controls/archetypeMeta'
import { ElevenLabsAudioSource } from './ElevenLabsAudioSource'
import {
  ContextPicker,
  ElevenArrangementEditor,
  MusicDuration,
  type Tr,
} from './ElevenArrangementEditor'
import { ElevenMusicDetails } from './ElevenMusicDetails'
import { ElevenSpeechShortcut } from './ElevenSpeechShortcut'
import './elevenMusicPanel.css'

type Props = { node: GenerationCanvasNode; mode: string; disabled: boolean }
function useFields(node: GenerationCanvasNode) {
  const { i18n } = useTranslation()
  const tr: Tr = (zh, en) => (i18n.language?.startsWith('en') ? en : zh)
  const meta = node.meta || {},
    spec = record(meta.elevenLabs),
    model = String(meta.modelKey || spec.id || '')
  function change(next: Record<string, unknown>) {
    const state = canvas.getState(),
      latest = state.nodes.find((n) => n.id === node.id)
    if (latest && latest.meta?.modelKey === model && latest.status !== 'running' && latest.status !== 'queued')
      state.updateNode(node.id, { meta: { ...latest.meta, ...next } })
  }
  const arch = elevenLabsArchetype(model, meta)
  const draft = record(meta.music_arrangement)
  const select = (id: string, plan?: Arrangement) => {
    if (!arch) return
    const next = applyArchetypeModeSwitch(meta, arch, id)
    if (id === 'arrange_music' && (plan || !Array.isArray(draft.sections)))
      next.music_arrangement = plan || blankArrangement()
    change(next)
  }
  return { meta, model, arch, draft, select, change, tr }
}
const modeNames: Record<string, [string, string]> = {
  music: ['文字配乐', 'Text'],
  arrange_music: ['分段编曲', 'Arrange'],
  video_music: ['视频配乐', 'Video'],
  reference_music: ['参考创作', 'Reference'],
  inpaint: ['局部重绘 / 续写', 'Edit / extend'],
  extract_music: ['提取编曲', 'Extract plan'],
}

const modeIcons: Record<string, typeof IconMusic> = {
  music: IconTypography, arrange_music: IconAdjustmentsHorizontal, video_music: IconMovie,
  reference_music: IconWaveSine, inpaint: IconPencil, extract_music: IconListDetails,
}

export function ElevenMusicPanel({
  node,
  mode,
  disabled,
  onExpand,
  children,
  onHold,
}: Props & { onExpand: () => void; children: React.ReactNode; onHold: (reason: string) => void }) {
  const { meta, model, arch, draft, select, change, tr } = useFields(node)
  const [feesOpen, setFeesOpen] = React.useState(false)
  const feeId = React.useId()
  const connected = canvas((s) =>
    s.edges.some(
      (e) =>
        e.target === node.id &&
        s.nodes.some(
          (n) =>
            n.id === e.source &&
            (n.kind === 'audio' || n.kind === 'video' || ['audio', 'video'].includes(String(n.result?.type))),
        ),
    ),
  )
  const media =
    connected || [meta.referenceAudioUrls, meta.referenceVideoUrls].some((x) => Array.isArray(x) && x.length)
  const isVideo = mode === 'video_music',
    isPlan = mode === 'arrange_music',
    extract = mode === 'extract_music',
    reference = mode === 'reference_music',
    edit = mode === 'inpaint'
  const extending = edit && (meta.edit_direction === 'before' || meta.edit_direction === 'after')
  const loop = edit && meta.edit_direction === 'loop'
  const length = (
    <MusicDuration
      value={Number(meta.music_length_ms ?? 30000)}
      onChange={(music_length_ms) => change({ music_length_ms })}
      label={extending ? tr('新增时长（秒）', 'Add (s)') : reference ? tr('成曲时长（秒）', 'Output duration (s)') : tr('时长（秒）', 'Duration (s)')}
    />
  )
  return (
    <section className="eleven-audio-panel em-panel" aria-label={uiText('musicGenerationGuide')}>
      <header className="em-heading">
        <h3><IconMusic size={18} aria-hidden />{tr('配乐创作', 'Music studio')}</h3>
        {reference || edit ? (
          <button type="button" className="em-fees" aria-expanded={feesOpen} aria-controls={feeId}
            title={uiText('uploadFeesAndCopyrightChecks')} onClick={() => setFeesOpen(open => !open)}>
            <IconInfoCircle size={14} aria-hidden />
            {reference ? tr('上传选段和生成分别计费', 'Clip upload and generation billed separately')
              : tr('首次上传整曲和生成分别计费', 'Full upload and generation billed separately')}
            <IconChevronDown size={13} aria-hidden />
          </button>
        ) : <span className="em-badge">{extract ? tr('上传计费', 'Paid upload') : tr('按量计费', 'Pay per use')}</span>}
      </header>
      <ElevenConnectionBadge />
      {(reference || edit) && <div id={feeId} hidden={!feesOpen} className="em-fee-info">
        <strong>{uiText('uploadFeesAndCopyrightChecks')}</strong>
        <p>{reference ? uiText('musicReferenceClipUpload') : uiText('theEntireFileIsUploadedTheSelectionDefines')}</p>
        <p>{tr('同一项目使用相同密钥时，会复用已成功上传的素材。', 'Previously uploaded tracks are reused in the same project with the same key.')}</p>
      </div>}
      {mode === 'music' && <ElevenSpeechShortcut node={node} disabled={disabled} />}
      {model === 'music_v1' && (
        <p className="em-warning">
          {tr(
            '官方计划于 2027 年 1 月 31 日停用 v1，建议选择 Music v2.5。',
            'v1 retires on January 31, 2027. Choose Music v2.5.',
          )}
        </p>
      )}
      <fieldset className="em-stack" disabled={disabled}>
        {arch && arch.modes.length > 1 && (
          <div className="em-modes em-main-modes" role="group" aria-label={tr('创作方式', 'Music mode')}>
            {Object.entries(modeNames)
              .filter(([id]) => arch.modes.some((m) => m.id === id))
              .map(([id, labels]) => (
                <button type="button" key={id} aria-pressed={mode === id} onClick={() => select(id)}>
                  {React.createElement(modeIcons[id], { size: 16, stroke: 1.7, 'aria-hidden': true })}
                  {tr(...labels)}
                </button>
              ))}
          </div>
        )}
        {(mode === 'music' || isPlan) && media && (
          <p className="em-warning">
            {tr('当前模式不上传已连接或已添加的音视频。', 'This mode ignores connected and attached media.')}
          </p>
        )}
        {mode === 'music' && (
          <>
            <div className="em-pair">
              {meta.music_auto_length === true ? (
                <label className="em-field">
                  {tr('时长', 'Duration')}
                  <input value={tr('由模型决定', 'Automatic')} disabled />
                </label>
              ) : (
                length
              )}
              <label className="em-field">
                {tr('人声', 'Vocals')}
                <select
                  value={meta.force_instrumental === false ? 'allow' : 'off'}
                  onChange={(e) => change({ force_instrumental: e.target.value === 'off' })}
                >
                  <option value="off">{tr('纯音乐', 'Instrumental')}</option>
                  <option value="allow">{tr('允许人声', 'Allow vocals')}</option>
                </select>
              </label>
            </div>
            <label className="em-check">
              <input
                type="checkbox"
                checked={meta.music_auto_length === true}
                onChange={(e) => change({ music_auto_length: e.target.checked })}
              />
              {tr('自动决定时长', 'Automatic length')}
            </label>
          </>
        )}
        {isPlan && (
          <ElevenArrangementEditor
            node={node}
            model={model}
            draft={Array.isArray(draft.sections) ? (draft as Arrangement) : blankArrangement()}
            change={change}
            tr={tr}
            onHold={onHold}
          />
        )}
        {isVideo && (
          <p>
            {tr(
              '拖动缩略图调整顺序。最多 10 个视频，合计 200 MB、10 分钟。',
              'Drag clips to reorder. Up to 10 videos, 200 MB and 10 minutes combined.',
            )}
          </p>
        )}
        {edit && (
          <>
            <div role="group" className="em-modes em-edit-actions" aria-label={tr('改编方式', 'Edit action')}>
              {[
                ['replace', tr('替换选段', 'Replace')],
                ['before', tr('补前奏', 'Prepend')],
                ['after', tr('续写结尾', 'Extend')],
                ['loop', tr('循环过渡', 'Loop')],
              ].map(([id, label]) => (
                <button
                  type="button"
                  key={id}
                  aria-pressed={(meta.edit_direction || 'replace') === id}
                  onClick={() => change({ edit_direction: id })}
                >
                  {label}
                </button>
              ))}
            </div>
            <p>
              {loop
                ? tr(
                    '重复所选片段两次，在中间生成衔接音乐。总时长最多 10 分钟。',
                    'Play the selected slice twice with a new transition in between. Up to 10 minutes.',
                  )
                : extending
                  ? tr(
                      '保留整首原曲，续写后总时长最多 10 分钟。',
                      'Keeps the full track. Total length up to 10 minutes.',
                    )
                  : uiText('inpaintingChangeTheArrangementOrLyricsInA')}
            </p>
          </>
        )}
        {extract && (
          <p className="em-warning">
            {tr(
              '将完整原曲上传到 ElevenLabs，提取段落、歌词时间和波形。上传按作曲同价计费，版权拒绝仍收一半费用。请确保有权使用。',
              'Uploads the entire track for a plan, word timings and waveform. Costs as much as generation. Copyright rejection still costs half. Use authorized audio only.',
            )}
          </p>
        )}
        {reference || edit || extract ? (
          <ElevenLabsAudioSource key={mode} node={node} mode={mode} onHold={onHold}>{children}</ElevenLabsAudioSource>
        ) : children}
        {(reference || edit) && (
          <>
            <div className={reference ? "em-pair em-output" : "em-pair"}>
              {(reference || extending) && length}
              {loop && (
                <MusicDuration
                  label={tr('过渡时长（秒）', 'Transition (s)')}
                  max={120}
                  value={Number(meta.music_bridge_ms ?? 3000)}
                  onChange={(music_bridge_ms) => change({ music_bridge_ms })}
                />
              )}
              {reference ? (
                <div className="em-field">
                  <span>{tr('参考强度', 'Influence')}</span>
                  <div className="em-strength" role="group" aria-label={tr('参考强度', 'Influence')}>
                    {[
                      ['low', tr('弱', 'Low')], ['medium', tr('中', 'Mid')],
                      ['high', tr('强', 'High')], ['xhigh', tr('很强', 'Max')],
                    ].map(([id, label]) => <button type="button" key={id} aria-pressed={(meta.condition_strength || 'medium') === id}
                      onClick={() => change({ condition_strength: id })}>{label}</button>)}
                  </div>
                </div>
              ) : (
                <ContextPicker
                  value={String(meta.music_context || 'high')}
                  change={(music_context) => change({ music_context })}
                  tr={tr}
                />
              )}
              {edit && !extending && !loop && (
                <Avoid value={meta.music_avoid} tr={tr} set={(music_avoid) => change({ music_avoid })} />
              )}
            </div>
          </>
        )}
        {isVideo && (
          <>
            <label className="em-field">
              {tr('风格标签', 'Style tags')}
              <input
                placeholder={tr('用逗号分隔，最多 10 项', 'Up to 10, comma-separated')}
                value={String(meta.video_tags || '')}
                onChange={(e) => change({ video_tags: e.target.value })}
              />
            </label>
            <div className="em-row">
              <label className="em-check">
                <input
                  type="checkbox"
                  checked={meta.use_audio_as_reference === true}
                  onChange={(e) => change({ use_audio_as_reference: e.target.checked })}
                />
                {tr('参考视频原声', 'Use original audio')}
              </label>
              <label className="em-check">
                <input
                  type="checkbox"
                  checked={meta.add_sfx === true}
                  onChange={(e) => change({ add_sfx: e.target.checked, separate_tracks: false })}
                />
                {tr('生成音效', 'Add sound effects')}
              </label>
              {meta.add_sfx === true && (
                <label className="em-check">
                  <input
                    type="checkbox"
                    checked={meta.separate_tracks === true}
                    onChange={(e) => change({ separate_tracks: e.target.checked })}
                  />
                  {tr('音乐与音效分轨', 'Separate tracks')}
                </label>
              )}
            </div>
          </>
        )}
      </fieldset>
      {!isPlan && !extract && (
        <div className="em-row em-between em-caption">
          <strong>
            {isVideo
              ? tr('配乐描述（可选）', 'Description (optional)')
              : edit || reference
                ? tr('音乐风格', 'Style')
                : uiText('musicDescription')}
          </strong>
          <button type="button" onClick={onExpand}>
            {tr('展开编辑', 'Expand')}
          </button>
        </div>
      )}
    </section>
  )
}

function Avoid({ value, set, tr }: { value: unknown; set: (value: string) => void; tr: Tr }) {
  return (
    <label className="em-field">
      {tr('排除风格', 'Avoid')}
      <input
        value={String(value ?? '')}
        placeholder={tr('逗号分隔', 'Comma-separated')}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  )
}
function formatName(format: string, tr: Tr) {
  if (format === 'auto') return tr('MP3 · 模型推荐', 'MP3 · Auto')
  const [codec, rate, bitrate] = format.split('_')
  return (
    (codec === 'pcm' ? 'WAV / PCM' : codec.toUpperCase()) +
    ' · ' +
    Number(rate) / 1000 +
    ' kHz' +
    (bitrate ? ' / ' + bitrate + ' kbps' : '')
  )
}

export function ElevenMusicOptions({ node, mode, disabled, issue }: Props & { issue: string }) {
  const { meta, model, change, select, tr } = useFields(node)
  const withLyrics = mode === 'reference_music' || mode === 'inpaint'
  const withAvoid = mode === 'reference_music' || (mode === 'inpaint' && ['before', 'after', 'loop'].includes(String(meta.edit_direction)))
  const video = mode === 'video_music',
    stems = mode === 'stems',
    extract = mode === 'extract_music'
  const standard = !video && !stems && !extract
  const formatKey = video ? 'video_music_format' : 'output_format'
  const format = String(meta[formatKey] ?? (standard ? 'auto' : 'mp3_44100_128'))
  const response = standard ? String(meta.music_response || 'audio') : 'audio'
  const stream = response.includes('stream'),
    detailed = response.includes('detailed')
  const canSign = !stream && (format === 'auto' || format.startsWith('mp3_'))
  const check = (key: string, label: string, fallback = false, locked = false) => (
    <label className="em-check">
      <input
        type="checkbox"
        checked={!locked && (meta[key] ?? fallback) === true}
        disabled={locked}
        onChange={(e) => change({ [key]: e.target.checked })}
      />
      {label}
    </label>
  )
  return (
    <div className="eleven-audio-panel em-panel em-options">
      {withLyrics && (
        <details className="em-fold">
          <summary>
            {withAvoid ? tr('歌词与风格限制', 'Lyrics & exclusions') : uiText('lyricsSectionInstructions')}
            <span>{meta.music_lyrics || (withAvoid && meta.music_avoid) ? tr('已填写', 'Edited') : tr('可选', 'Optional')}</span>
          </summary>
          <fieldset className="em-stack" disabled={disabled}>
            <label className="em-field">
              {uiText('lyricsSectionInstructions')}
              <textarea aria-label={uiText('lyricsSectionInstructions')} rows={3} value={String(meta.music_lyrics || '')}
                placeholder={uiText('instrumentalEnterSectionNamesLyricsOrPerformanceInstructions')}
                onChange={e => change({ music_lyrics: e.target.value })} />
            </label>
            <p>{uiText('upTo30Lines200CharactersPerLine')}</p>
            {withAvoid && <Avoid value={meta.music_avoid} tr={tr} set={(music_avoid) => change({ music_avoid })} />}
          </fieldset>
        </details>
      )}
      {!extract && (
        <details className="em-fold">
          <summary>
            {tr('输出与高级设置', 'Output & advanced')}
            <span>
              {formatName(format, tr)}
              {meta.finetune_id && !stems ? ' · ' + tr('微调', 'Finetuned') : ''}
            </span>
          </summary>
          <fieldset className="em-stack" disabled={disabled}>
            <label className="em-field">
              {tr('输出格式', 'Format')}
              <select value={format} onChange={(e) => change({ [formatKey]: e.target.value, sign_with_c2pa: false })}>
                {(standard ? MUSIC_FORMATS : MEDIA_FORMATS).map((f) => (
                  <option value={f} key={f}>
                    {formatName(f, tr)}
                  </option>
                ))}
              </select>
            </label>
            <p>
              {tr(
                '部分高音质格式需要更高等级的套餐。原始采样音频会封装为 WAV。',
                'Some formats require a higher plan. Raw audio is saved as WAV.',
              )}
            </p>
            {standard && (
              <label className="em-field">
                {tr('返回内容', 'Response')}
                <select
                  value={response}
                  onChange={(e) =>
                    change({
                      music_response: e.target.value,
                      ...(e.target.value.includes('stream') ? { sign_with_c2pa: false } : {}),
                    })
                  }
                >
                  <option value="audio">{tr('仅音频', 'Audio')}</option>
                  <option value="detailed">{tr('音频与编曲详情', 'Audio & details')}</option>
                  <option value="stream">{tr('流式接收音频', 'Stream audio')}</option>
                  <option value="detailed_stream">{tr('流式接收音频与详情', 'Stream audio & details')}</option>
                </select>
              </label>
            )}
            {stream && (
              <p>{tr('分批接收，完成后可试听。', 'Audio is received in chunks and playable once complete.')}</p>
            )}
            {detailed && (
              <div className="em-row">
                {check('with_timestamps', tr('逐词时间', 'Word timings'), true)}
                {check('with_waveform_visual', tr('波形数据', 'Waveform'), true)}
              </div>
            )}
            {standard && mode !== 'music' && (
              <label className="em-field">
                {tr('随机种子（可选）', 'Seed (optional)')}
                <input
                  type="number"
                  min={0}
                  max={2147483647}
                  placeholder={tr('固定种子可让结果更接近', 'Helps with consistency')}
                  value={String(meta.music_seed ?? '')}
                  onChange={(e) => change({ music_seed: e.target.value })}
                />
              </label>
            )}
            {mode === 'arrange_music' &&
              model === 'music_v1' &&
              !stream &&
              check('respect_sections_durations', tr('严格按段落时长生成', 'Respect section durations'), true)}
            {!stems && (
              <>
                <ElevenMusicFinetunes
                  modelKey={model}
                  value={String(meta.finetune_id || '')}
                  selectedName={String(meta.music_finetune_name || '')}
                  disabled={disabled}
                  onChange={(finetune_id, name) => change({ finetune_id, music_finetune_name: name || '' })}
                />
                {!!meta.finetune_id && (
                  <label className="em-field">
                    {tr('微调强度', 'Finetune strength')} · {Math.round(Number(meta.finetune_strength ?? 1) * 100)}%
                    <input
                      type="range"
                      min={0.01}
                      max={1}
                      step={0.01}
                      value={Number(meta.finetune_strength ?? 1)}
                      onChange={(e) => change({ finetune_strength: Number(e.target.value) })}
                    />
                  </label>
                )}
              </>
            )}
            {canSign && check('sign_with_c2pa', tr('加入 C2PA 来源签名', 'Sign with C2PA'))}
            {standard &&
              supportsEditing(model) &&
              check(
                'store_for_inpainting',
                tr('将生成曲保存在云端，方便后续改编', 'Store generated song for future edits'),
                true,
                meta.music_private === true,
              )}
            {check(
              'music_private',
              tr('零留存（仅企业账号，不支持上传原曲）', 'Zero retention (enterprise, no song uploads)'),
            )}
          </fieldset>
          {!stems && (
            <details className="em-help">
              <summary>{uiText('referenceMusicAndOfficialCapabilities')}</summary>
              <p>{uiText('musicV2V25SupportsReferenceDemoAnd')}</p>
              <a href="https://elevenlabs.io/docs/overview/capabilities/music" target="_blank" rel="noreferrer">
                {uiText('viewOfficialMusicCapabilities')}
              </a>
            </details>
          )}
        </details>
      )}
      {extract && meta.music_private === true && check('music_private', tr('零留存', 'Zero retention'))}
      {issue && <p role="alert">{issue}</p>}
      {!stems && (
        <ElevenMusicDetails
          key={node.result?.id}
          raw={node.result?.raw}
          tr={tr}
          disabled={disabled}
          onLoadPlan={(plan) => select('arrange_music', plan)}
        />
      )}
    </div>
  )
}
