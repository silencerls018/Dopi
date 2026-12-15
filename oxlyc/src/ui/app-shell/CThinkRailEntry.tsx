import { uiText } from '../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../design'
import { CThinkLogo } from './CThinkLogo'
import { NAVIGATION_RAIL_LABEL_CLASS } from './navigationRailStyles'
import { useCThinkRunning } from '../../workbench/generationCanvas/nodes/cthink/cthinkPresence'
import { cthinkText } from '../../workbench/generationCanvas/nodes/cthink/cthinkText'

export function CThinkRailEntry() {
  useTranslation()
  const running = useCThinkRunning()
  const [error, setError] = React.useState('')
  const [opening, setOpening] = React.useState(false)
  const open = async () => {
    setOpening(true)
    setError('')
    try {
      const { openCThinkFromNavigation } =
        await import('../../workbench/generationCanvas/nodes/cthink/openCThinkFromNavigation')
      await openCThinkFromNavigation()
    } catch (reason) {
      setError(cthinkText(reason instanceof Error ? reason.message : reason))
    } finally {
      setOpening(false)
    }
  }
  if (!running) return null
  return (
    <div className="relative">
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={uiText('openCThinkAi')}
            title={uiText('cThinkAi')}
            disabled={opening}
            onClick={() => void open()}
            className="studio-rail__button relative flex w-12 cursor-pointer flex-col items-center justify-center gap-1 rounded-oxlyc-sm border-0 bg-transparent py-1.5 text-oxlyc-ink-60 transition-colors hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink disabled:opacity-60"
          >
            <CThinkLogo />
            <span className={NAVIGATION_RAIL_LABEL_CLASS}>{uiText('cThinkAi')}</span>
          </button>
        </TooltipTrigger>
        <TooltipContent side="right">{uiText('cThinkAiOpenStandaloneWorkspace')}</TooltipContent>
      </Tooltip>
      {error ? (
        <div
          role="alert"
          className="absolute left-full top-0 z-[100] ml-2 w-56 rounded-lg border border-oxlyc-line bg-oxlyc-paper p-3 text-xs text-oxlyc-ink shadow-lg"
        >
          <p>{error}</p>
          <button type="button" className="mt-2 underline" onClick={() => setError('')}>
            {uiText('close')}</button>
        </div>
      ) : null}
    </div>
  )
}
