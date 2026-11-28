/** CNB sync must not inherit a stale desktop proxy. Scope the bypass to this
 * child process and CNB host; custom Git servers retain their network settings. */
export function promptSyncGitEnv(remote: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...base, GIT_TERMINAL_PROMPT: '0' }
  let direct = false
  try {
    const url = new URL(remote)
    direct = url.protocol === 'https:' && url.hostname === 'cnb.cool' && !url.port
  } catch { /* Local repositories are also used by the isolated sync tests. */ }
  if (!direct) return env

  // libcurl honors NO_PROXY even when Git's http.proxy is configured.
  const bypass = [...new Set([
    ...(base.NO_PROXY || '').split(','), ...(base.no_proxy || '').split(','), 'cnb.cool',
  ].map(value => value.trim()).filter(Boolean))].join(',')
  return { ...env, NO_PROXY: bypass, no_proxy: bypass }
}
