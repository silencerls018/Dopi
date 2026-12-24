/** ACP cancellation can end the entire reply. Prefer declining only the requested
 * operation. Never choose a persistent grant, even if it is the only alternative. */
export function acpPermission(options: unknown, restricted: boolean) {
  const choices = Array.isArray(options) ? options : []
  const once = (kind: 'allow_once' | 'reject_once'): string | undefined => {
    const id = choices.find(item => item?.kind === kind && typeof item.optionId === 'string' && item.optionId)?.optionId
    return id && choices.filter(item => item?.optionId === id).length === 1 ? id : undefined
  }
  const allow = restricted ? undefined : once('allow_once')
  const deny = once('reject_once')
  return {
    canRequest: !!allow,
    response(approved = false) {
      const optionId = approved && allow ? allow : deny
      return { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } }
    },
  }
}
