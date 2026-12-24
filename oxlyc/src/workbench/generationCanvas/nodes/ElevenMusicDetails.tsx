import React from 'react'
import { readArrangement, type Arrangement } from '../../../../electron/catalog/elevenMusicArrangement'
import { record } from '../../../../electron/catalog/elevenLabsSchema'
import type { Tr } from './ElevenArrangementEditor'

export function ElevenMusicDetails({
  raw,
  tr,
  onLoadPlan,
  disabled,
}: {
  raw: unknown
  tr: Tr
  onLoadPlan: (plan: Arrangement) => void
  disabled: boolean
}) {
  const result = record(raw),
    info = record(result.musicDetails),
    meta = record(info.song_metadata)
  const [error, setError] = React.useState('')
  const [confirm, setConfirm] = React.useState(false)
  const words = Array.isArray(info.words_timestamps) ? info.words_timestamps : []
  const wave = Array.isArray(info.waveform_visual) ? info.waveform_visual : []
  const title = String(
    meta.title ||
      (result.elevenLabsMode === 'extract_music' ? tr('原曲分析', 'Track analysis') : tr('配乐详情', 'Music details')),
  )
  if (!result.musicDetails && !result.songId) return null
  const tags = [meta.genres, meta.languages].flatMap((list) => (Array.isArray(list) ? list : [])).join(' · ')
  return (
    <details className="em-fold em-result" open={result.elevenLabsMode === 'extract_music' || undefined}>
      <summary>
        {title}
        <span>{tr('查看结果', 'View result')}</span>
      </summary>
      <div className="em-stack">
        {!!meta.description && <p>{String(meta.description)}</p>}
        {tags && <p>{tags}</p>}
        {meta.is_explicit === true && <p>{tr('含露骨内容', 'Explicit content')}</p>}
        {!!result.songId && (
          <label className="em-field">
            {tr('原曲编号', 'Song ID')}
            <input readOnly onFocus={(e) => e.currentTarget.select()} value={String(result.songId)} />
          </label>
        )}
        {!!wave.length && (
          <svg
            className="em-wave"
            viewBox="0 0 360 32"
            preserveAspectRatio="none"
            aria-label={tr('音量变化', 'Waveform')}
            role="img"
          >
            <path
              stroke="currentColor"
              strokeWidth="1.2"
              d={Array.from({ length: 180 }, (_, i) => {
                const peak =
                  Math.max(
                    20,
                    ...wave
                      .slice(Math.floor((i * wave.length) / 180), Math.ceil(((i + 1) * wave.length) / 180))
                      .map((n) => Math.abs(Number(n))),
                  ) * 0.015
                return 'M' + (i * 2 + 1) + ' ' + (16 - peak) + 'v' + peak * 2
              }).join(' ')}
            />
          </svg>
        )}
        {!!words.length && (
          <details>
            <summary>
              {tr('歌词时间轴', 'Word timings')} · {words.length}
            </summary>
            <div className="em-scroll em-words">
              {words
                .map((item) => {
                  const w = record(item)
                  return [Number(w.start_ms) / 1000, Number(w.end_ms) / 1000].join('–') + 's　' + String(w.word)
                })
                .join('\n')}
            </div>
          </details>
        )}
        {info.composition_plan ? (
          <div className="em-row">
            {confirm && (
              <p>{tr('将替换本节点的分段草稿，保留音频。', 'Replaces the current draft and keeps the audio.')}</p>
            )}
            <button
              type="button"
              disabled={disabled}
              className="em-button"
              onClick={(event) => {
                if (!confirm) {
                  setConfirm(true)
                  return
                }
                try {
                  onLoadPlan(readArrangement(info.composition_plan))
                  setConfirm(false)
                  const fold = event.currentTarget.closest('details')
                  if (fold) fold.open = false
                } catch (e) {
                  setError(String(e))
                }
              }}
            >
              {confirm ? tr('确认替换', 'Replace draft') : tr('载入分段编曲', 'Edit arrangement')}
            </button>
            {confirm && (
              <button type="button" onClick={() => setConfirm(false)}>
                {tr('取消', 'Cancel')}
              </button>
            )}
          </div>
        ) : (
          result.elevenLabsMode === 'extract_music' && (
            <p>
              {tr(
                '官方未返回方案，请先核对官网记录，避免再次上传扣费。',
                'No plan returned. Check upload history before retrying.',
              )}
            </p>
          )
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </details>
  )
}
