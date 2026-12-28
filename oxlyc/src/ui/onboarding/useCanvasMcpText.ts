import { useTranslation } from 'react-i18next'
import type { zhCanvasMcp } from '../../i18n/locales/canvasMcp'
import type { zhOnboardingProviders } from '../../i18n/locales/onboardingProviders'

type Args = Record<string, string | number | null>
type Label = Exclude<keyof typeof zhCanvasMcp, 'where'> | `where.${keyof typeof zhCanvasMcp.where}`
export function useCanvasMcpText() {
  const { t } = useTranslation()
  return {
    t: (key: Label, args?: Args) => t('onboardingProviders.canvasMcp.' + key, args),
    legacy: (key: keyof typeof zhOnboardingProviders.assistant, args?: Args) => t('onboardingProviders.assistant.' + key, args),
  }
}
