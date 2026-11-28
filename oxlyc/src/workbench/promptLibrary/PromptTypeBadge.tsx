import { DotMatrixIcon } from '../../ui/app-shell/DotMatrixIcon'
import { useTranslation } from 'react-i18next'
import type { PromptMediaType } from '../api/promptLibraryApi'

export function PromptTypeBadge({ type }: { type: PromptMediaType }) {
  const { t } = useTranslation()
  const label = t(type === 'video' ? 'libraries.prompt.card.video' : 'libraries.prompt.card.image')
  return (
    <span role="img" aria-label={label} title={label}
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-white/30 bg-black/80 text-white shadow-sm">
      <DotMatrixIcon name={type === 'video' ? 'preview' : 'media-image'} size={21} />
    </span>
  )
}
