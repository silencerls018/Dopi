import { motion, useReducedMotion } from 'framer-motion'
import { useTranslation } from 'react-i18next'

/** Native probes have no percentage. Show activity without inventing completion progress. */
export function AccountDetectionProgress({ label }: { label?: string } = {}): React.JSX.Element {
  const { t } = useTranslation()
  const reducedMotion = useReducedMotion()
  return <div className="mt-2 h-1 overflow-hidden rounded-pill bg-oxlyc-ink-10" role="progressbar" aria-label={label || t('settings.textApi.accounts.detectionProgress')}>
    <motion.div className="h-full w-1/3 rounded-pill bg-oxlyc-accent" initial={{ x: reducedMotion ? '100%' : '-100%' }}
      animate={{ x: reducedMotion ? '100%' : ['-100%', '300%'] }} transition={reducedMotion ? { duration: 0 } : { duration: 1.5, repeat: Infinity, ease: 'linear' }} />
  </div>
}
