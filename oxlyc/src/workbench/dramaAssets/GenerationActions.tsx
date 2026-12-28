import { assetText } from './assetText'
import { IconSparkles } from '@tabler/icons-react'

export function GenerationActions({ studio, overview, turnaround, count, writing, retryWriting, directLabel,
  directIssue, manual, disabled, previewDisabled, directDisabled, directOnly, start }: {
  directOnly?: boolean
  studio: boolean
  overview: boolean
  turnaround: boolean
  count: number
  writing: boolean
  retryWriting: boolean
  directLabel?: string
  directIssue?: string
  manual?: boolean
  disabled: boolean
  previewDisabled: boolean
  directDisabled: boolean
  start: (direct?: boolean) => Promise<void>
}) {
  const primaryDirect = !!directLabel && (directOnly || (!writing || manual) && !directDisabled)
  return <>
    {(!directOnly || !directLabel) && <button type="button" className={primaryDirect ? undefined : 'primary'} onClick={() => void start()}
      disabled={disabled || previewDisabled || !count}>
      {overview ? assetText('核对生成清单') : turnaround ? assetText('确认生成三视图') : retryWriting ? assetText('重试写词')
        : studio && writing ? <><IconSparkles size={17} aria-hidden />{assetText('写词并预览 ·')} {count} {assetText('项')}</> : assetText('预览提示词')}
    </button>}
    {directLabel && <button type="button" className={primaryDirect ? 'primary' : undefined}
      data-direct-generation title={directIssue || assetText('跳过写词和预览，直接提交给图片模型')}
      onClick={() => void start(true)} disabled={disabled || directDisabled}>{directLabel}</button>}
  </>
}
