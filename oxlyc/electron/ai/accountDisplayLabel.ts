/** Only call with public account name / nickname / email fields from a verified client. */
export function accountDisplayLabel(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value !== 'string' || !value || value.length > 254 || /[\p{Cc}\p{Cf}]/u.test(value)) continue
    const name = value.normalize('NFKC').trim().replace(/ +/g, ' ')
    if (name.includes('@')) {
      const masked = maskedEmail(name)
      if (masked) return masked
      continue
    }
    // Reject identifiers, tokens, phone numbers, URLs, control codes and diagnostic text.
    if (!/^[\p{L}\p{N}\p{M}\p{Extended_Pictographic}_.·'’ -]{1,40}$/u.test(name) || !/\p{L}/u.test(name)
      || /(?:\d[\s.-]*){7}|[a-z0-9_-]{24,}|^(?:bearer\b|sk-|token\b|api[ _-]?key\b|eyJ|undefined$|null$)/i.test(name)) continue
    return name
  }
}

function maskedEmail(value: string): string | undefined {
  const parts = value.split('@')
  if (parts.length !== 2) return
  const [local, domain] = parts
  if (!/^[a-z0-9][a-z0-9._+%-]{0,63}$/i.test(local) || local.endsWith('.') || local.includes('..')) return
  const labels = domain.split('.')
  const suffix = labels.pop()
  if (!suffix || !/^[a-z]{2,12}$/i.test(suffix) || !labels.length
    || !labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return
  const head = local.length >= 7 ? 2 : local.length > 1 ? 1 : 0
  const tail = local.length >= 7 ? 2 : local.length >= 4 ? 1 : 0
  const name = local.slice(0, head) + '***' + local.slice(local.length - tail)
  return name + '@' + (labels[0].length > 1 ? labels[0][0] : '') + '***.' + suffix
}
