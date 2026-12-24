import i18n from '../../i18n'
import { elevenPermissionName } from '../../../electron/catalog/elevenLabsErrors'
import type { GenerationErrorReport } from './classifyError'

const pages = {
  permissions: 'https://elevenlabs.io/app/developers/api-keys',
  logs: 'https://elevenlabs.io/app/developers/request-log',
  plan: 'https://elevenlabs.io/app/subscription/api',
  voices: 'https://elevenlabs.io/app/voice-lab',
}

/** Read only our own error envelope. Older releases persisted an HTTP status without a reason code. */
export function narrateElevenLabs(message: string, raw: string, mode?: string): GenerationErrorReport | undefined {
  const match = /^(?:Error:\s*)?ElevenLabs HTTP (\d{3})(?:（([a-z][a-z0-9_]{0,79})）)?[：:]\s*(?:\[(music_upload|music_generate)\]\s*)?(.*)/.exec(message)
  if (!match) return
  const [, status, code, stage, text] = match
  const [summary, upstream] = text.split(' Request ID: ')[0].split(' 官方原因：')
  const providerMessage = upstream?.slice(0, 240)
  const rejected = status === '400' || status === '422'
  function report(kind: GenerationErrorReport['kind'], id: string, page?: keyof typeof pages, setting?: string): GenerationErrorReport {
    const key = 'generationCommon.observability.error.elevenLabs.'
    return {
      kind, raw,
      // NodeErrorReport suppresses duplicate actions. Never offer a one-click resubmission of rejected input.
      primary: 'open-model-access', secondary: rejected || kind === 'content-policy' ? 'open-model-access' : 'retry',
      reason: i18n.t(key + id + '.reason'),
      hint: i18n.t(key + id + '.hint', { setting }),
      ...(page ? { helpLink: { href: pages[page], label: i18n.t(key + page) } } : {}),
      ...(providerMessage ? { providerMessage } : {}),
    }
  }
  if (code === 'invalid_api_key' || /API Key 无效|Invalid API key/i.test(summary)) return report('auth', 'invalid')
  if (code === 'missing_api_key' || code === 'invalid_authorization_header') return report('auth', 'credentials')
  if (code === 'workspace_access_denied') return report('account-gate', 'workspace', 'permissions')
  if (/^(quota_exceeded|insufficient_credits)$/.test(code) || summary.startsWith('额度不足'))
    return report('balance', 'credits', 'plan')
  if (/^(subscription_required|tier_subscription_required|feature_not_available)$/.test(code))
    return report('account-gate', 'subscription', 'plan')
  if (status === '402' || /^(payment_required|payment_issue)$/.test(code))
    return report('balance', 'billing', 'plan')
  if (code === 'voice_not_found' || summary.includes('目标音色不存在'))
    return report('input', 'voice', 'voices')
  // A documented missing scope takes priority over the node's current mode, which can have changed.
  const scope = /[（(]([a-z_]+)[）)]/.exec(summary)?.[1] || ''
  const required = elevenPermissionName(scope)
  if (required) return report('auth', 'missing', 'permissions', required)
  if (/^(insufficient_permissions|missing_permissions)$/.test(code) || /缺少此操作的权限|requires additional permissions/.test(summary))
    return report('auth', 'permission', 'permissions')
  if (/^(music_)?copyright_violation$/.test(code) || summary.startsWith('版权检查未通过'))
    return report('content-policy', 'copyright', 'logs')
  if (rejected) {
    if (code === 'bad_composition_plan') return report('input', 'composition', 'logs')
    if (code === 'bad_prompt') return report('input', 'prompt', 'logs')
    if (/^(invalid_audio|invalid_audio_format|invalid_file_type|unsupported_audio_format)$/.test(code))
      return report('input', 'audioFormat', 'logs')
    if (code === 'audio_too_long') return report('input', 'audioLong', 'logs')
    if (code === 'audio_too_short') return report('input', 'audioShort', 'logs')
    if (code === 'request_too_large') return report('input', 'tooLarge', 'logs')
    // The editable node's mode cannot tell us whether upload or generation failed on an old project.
    if (stage === 'music_upload') return report('asset-upload-failed', 'musicUpload', 'logs')
    if (stage === 'music_generate') return report('input', 'musicGenerate', 'logs')
    return report('input', 'rejected', 'logs')
  }
  if (status !== '401' && status !== '403') return
  const setting = mode === 'speech' ? 'Text to Speech' : mode === 'conversion' ? 'Speech to Speech' : undefined
  return setting ? report('auth', 'checkScope', 'logs', setting) : report('auth', 'denied', 'logs')
}
