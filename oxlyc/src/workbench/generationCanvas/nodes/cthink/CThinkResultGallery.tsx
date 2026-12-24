import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { AudioWaveformPlayer } from '../../../../media/AudioWaveformPlayer'
import { IconX } from '@tabler/icons-react'
import type { GenerationNodeResult } from '../../model/generationCanvasTypes'
import { cn } from '../../../../utils/cn'
import { CThinkLogo } from '../../../../ui/app-shell/CThinkLogo'

function resultDateLabel(timestamp: number | undefined): string {
  const date = new Date(timestamp || 0)
  if (!Number.isFinite(date.getTime()) || date.getTime() <= 0) return '日期未知'
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}

function resultsByDate(results: GenerationNodeResult[]): Array<{ label: string; results: GenerationNodeResult[] }> {
  const groups = new Map<string, GenerationNodeResult[]>()
  ;[...results]
    .sort((left, right) => Number(right.createdAt || 0) - Number(left.createdAt || 0))
    .forEach((result) => {
      const label = resultDateLabel(result.createdAt)
      groups.set(label, [...(groups.get(label) || []), result])
    })
  return [...groups].map(([label, rows]) => ({ label, results: rows }))
}

function ResultPreview({
  result,
  featured = false,
  onPreview,
}: {
  result: GenerationNodeResult
  featured?: boolean
  onPreview: () => void
}) {
  useTranslation()
  return (
    <div
      className={cn(
        'min-h-0 min-w-0 overflow-hidden bg-black/25',
        featured ? 'size-full' : 'rounded-xl border border-white/10',
      )}
    >
      <div
        className={cn(
          'flex min-h-0 min-w-0 items-center justify-center overflow-hidden',
          featured ? 'size-full p-2' : 'aspect-video',
        )}
      >
        {result.type === 'image' ? (
          <button
            type="button"
            aria-label={uiText('doubleClickToEnlargeTheGeneratedImage')}
            disabled={!result.url}
            title={uiText('doubleClickToEnlarge')}
            className="flex size-full min-h-0 min-w-0 cursor-zoom-in items-center justify-center"
            onDoubleClick={(event) => {
              event.stopPropagation()
              onPreview()
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onPreview()
              }
            }}
          >
            <img
              src={result.url}
              alt={uiText('generatedResults')}
              draggable={false}
              className="block h-auto max-h-full w-auto max-w-full object-contain"
            />
          </button>
        ) : null}
        {result.type === 'video' ? (
          <video src={result.url} controls className="block h-auto max-h-full w-auto max-w-full object-contain" />
        ) : null}
        {result.type === 'audio' && result.url ? <div className="w-[88%]"><AudioWaveformPlayer url={result.url} title={uiText('audioResults')} paletteKey={result.id} /></div> : null}
      </div>
    </div>
  )
}

export function CThinkResultGallery({
  results,
  activeResultId,
  onSelect,
  onPreview,
}: {
  results: GenerationNodeResult[]
  activeResultId: string
  onSelect: (id: string) => void
  onPreview: (url: string | null) => void
}) {
  const [historyOpen, setHistoryOpen] = React.useState(false)
  const [historyTileWidth, setHistoryTileWidth] = React.useState(220)
  const activeResult = results.find((result) => result.id === activeResultId) || results[0] || null

  return (
    <>
      <div className="relative min-h-[280px] flex-1 p-4 pb-2">
        <div className="cthink-result-frosted relative grid size-full place-items-center overflow-hidden rounded-md border border-white/10 bg-[linear-gradient(135deg,rgba(255,255,255,.045),rgba(255,255,255,.012)_42%,rgba(95,238,194,.018)),repeating-linear-gradient(0deg,transparent_0_3px,rgba(255,255,255,.012)_3px_4px),rgba(13,18,16,.62)] before:pointer-events-none before:absolute before:left-3 before:top-3 before:size-6 before:border-l before:border-t before:border-oxlyc-media-success/45 after:pointer-events-none after:absolute after:bottom-3 after:right-3 after:size-6 after:border-b after:border-r after:border-oxlyc-media-success/45">
          {activeResult ? (
            <ResultPreview
              result={activeResult}
              featured
              onPreview={() => onPreview(activeResult.url || null)}
            />
          ) : (
            <div className="grid justify-items-center gap-3 text-oxlyc-media-success/25">
              <CThinkLogo size={27} />
              <div className="text-xs tracking-[.2em]">{uiText('waitingForResults')}</div>
            </div>
          )}
        </div>
        {historyOpen ? (
          <div
            className="absolute inset-x-4 bottom-2 top-4 z-20 flex flex-col overflow-hidden rounded-md border border-oxlyc-media-success/20 bg-oxlyc-media-ground/98 shadow-2xl backdrop-blur-xl"
            onWheel={(event) => {
              event.stopPropagation()
              if (!event.ctrlKey) return
              event.preventDefault()
              setHistoryTileWidth((current) =>
                Math.max(120, Math.min(420, current + (event.deltaY < 0 ? 20 : -20))),
              )
            }}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-5 py-3">
              <div>
                <div className="font-medium">{uiText('history')}</div>
                <div className="mt-1 text-micro text-white/35">
                  {uiText('ctrlWheelToResizeThumbnailsCurrent')}{historyTileWidth}{uiText('px')}</div>
              </div>
              <button
                className="rounded-lg p-2 text-white/50 hover:bg-white/10"
                onClick={() => setHistoryOpen(false)}
              >
                <IconX size={18} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <div className="grid min-w-0 gap-4">
                {(['image', 'video', 'audio'] as const).map((kind) => {
                  const kindResults = results.filter((result) => result.type === kind)
                  if (!kindResults.length) return null
                  const kindLabel = kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频'
                  return (
                    <details key={kind} open className="rounded-xl border border-white/10 bg-white/[.025]">
                      <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
                        {kindLabel}（{kindResults.length}）
                      </summary>
                      <div className="grid gap-3 border-t border-white/10 p-3">
                        {resultsByDate(kindResults).map((group, groupIndex) => (
                          <details
                            key={group.label}
                            open={groupIndex === 0}
                            className="rounded-lg border border-white/10 bg-black/20"
                          >
                            <summary className="cursor-pointer px-3 py-2 text-xs text-white/60">
                              {group.label}（{group.results.length}）
                            </summary>
                            <div
                              className="grid items-start gap-3 border-t border-white/10 p-3"
                              style={{
                                gridTemplateColumns: `repeat(auto-fill, minmax(${historyTileWidth}px, 1fr))`,
                              }}
                            >
                              {group.results.map((result) => (
                                <button
                                  key={result.id}
                                  className={cn(
                                    'grid min-h-32 place-items-center overflow-hidden rounded-sm border bg-black/40 p-1 transition-[border-color,box-shadow]',
                                    result.id === activeResult?.id
                                      ? 'border-oxlyc-media-success shadow-[0_0_0_1px_rgba(110,231,183,.18)]'
                                      : 'border-white/10 hover:border-white/35',
                                  )}
                                  onClick={() => {
                                    onSelect(result.id)
                                    setHistoryOpen(false)
                                  }}
                                >
                                  {result.type === 'image' ? (
                                    <img
                                      src={result.url}
                                      alt=""
                                      className="block max-h-80 w-full object-contain"
                                    />
                                  ) : null}
                                  {result.type === 'video' ? (
                                    <video
                                      src={result.url}
                                      muted
                                      className="block max-h-80 w-full object-contain"
                                    />
                                  ) : null}
                                  {result.type === 'audio' ? (
                                    <span className="grid min-h-32 w-full place-items-center text-2xl text-oxlyc-media-accent">
                                      ♪
                                    </span>
                                  ) : null}
                                </button>
                              ))}
                            </div>
                          </details>
                        ))}
                      </div>
                    </details>
                  )
                })}
                {!results.length ? (
                  <div className="grid min-h-40 place-items-center text-sm text-white/30">{uiText('noGenerationHistoryYet')}</div>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>
      <div className="px-4 py-2">
        <button
          className={cn(
            'flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left text-xs transition-colors',
            historyOpen
              ? 'border-oxlyc-media-success/25 bg-oxlyc-media-success/[.055] text-oxlyc-media-success'
              : 'border-white/10 bg-white/[.025] text-white/55 hover:border-white/20 hover:bg-white/[.045]',
          )}
          onClick={() => setHistoryOpen((value) => !value)}
        >
          <span>{uiText('history')}{results.length ? `（${results.length}）` : ''}</span>
          <span className="text-white/35">{historyOpen ? uiText('collapse') : uiText('expand')}</span>
        </button>
      </div>
    </>
  )
}
