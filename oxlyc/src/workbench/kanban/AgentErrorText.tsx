import { uiText } from '../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import { explainAgentErrorChinese } from './agentErrorExplanation'

/** Keep the original diagnostic readable and copyable, with Chinese immediately below. */
export function AgentErrorText({ error }: { error: string }) {
  useTranslation()
  const explanation = explainAgentErrorChinese(error)
  return (
    <span className="block min-w-0 select-text whitespace-pre-wrap break-words">
      <span className="block">{error}</span>
      {explanation ? <span className="mt-1 block">{uiText('explanation')}{explanation}</span> : null}
    </span>
  )
}
