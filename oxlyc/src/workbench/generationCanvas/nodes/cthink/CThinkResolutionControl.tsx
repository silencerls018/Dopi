import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import { resolutionChoiceLabel, sortResolutionChoices } from './cthinkResolution'

export function CThinkResolutionControl({
  choices,
  value,
  onChange,
}: {
  choices: string[]
  value: string
  onChange: (value: string) => void
}) {
  useTranslation()
  if (!choices.length) return null
  return (
    <div className="grid min-w-0 gap-2 text-xs text-white/55" role="group" aria-label={uiText('imageDimensions')}>
      <label className="grid min-w-0 gap-2">
        <span>{uiText('aspectRatio2')}</span>
        <select
          aria-label={uiText('imageDimensions')}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="w-full min-w-0 cursor-pointer rounded-md border border-white/10 bg-oxlyc-media-surface px-3 py-2 text-xs leading-5 text-white/80 hover:border-white/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-oxlyc-media-success"
        >
          {sortResolutionChoices(choices).map((choice) => (
            <option key={choice} value={choice}>{resolutionChoiceLabel(choice)}</option>
          ))}
        </select>
      </label>
    </div>
  )
}
