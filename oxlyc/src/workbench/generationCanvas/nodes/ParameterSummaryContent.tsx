import { IconChevronDown, IconVolume, IconVolumeOff } from '@tabler/icons-react'
import { normalizeAspectRatioToWH } from './aspectRatio'

type Props = { parts: string[]; audio?: boolean; open?: boolean }
export default function ParameterSummaryContent({ parts, audio, open }: Props): React.JSX.Element {
  const wh = normalizeAspectRatioToWH(parts[0])?.split(':').map(Number)
  const ratio = wh ? wh[0] / wh[1] : 0
  return <>
    {ratio > 0 ? <span aria-hidden className="node-inline-summary__ratio" style={{ width: ratio >= 1 ? 14 : Math.max(5, 14 * ratio), height: ratio >= 1 ? Math.max(5, 14 / ratio) : 14 }} /> : null}
    <span className="node-inline-summary__text">{parts.join(' · ')}</span>
    {audio === undefined ? null : audio ? <IconVolume size={14} aria-hidden data-inline-audio="on" /> : <IconVolumeOff size={14} aria-hidden data-inline-audio="off" />}
    <IconChevronDown size={11} aria-hidden style={open ? { transform: 'rotate(180deg)' } : undefined} />
  </>
}
