type RunGit = (root: string, ...args: string[]) => Promise<string>

/** A local clone does not inherit its source's credential helper. Preserve the
 * cache's helper chain (including empty resets), without copying credentials or
 * unrelated Git settings into the temporary worktree. */
export async function inheritPromptSyncCredentials(cache: string, checkout: string, runGit: RunGit): Promise<void> {
  const config = await runGit(cache, 'config', '--local', '--no-includes', '--null', '--list')
  for (const record of config.split('\0')) {
    const split = record.indexOf('\n')
    if (split < 0) continue
    const key = record.slice(0, split)
    if (!/^credential(?:\..+)?\.(?:helper|usehttppath)$/i.test(key)) continue
    await runGit(checkout, 'config', '--local', '--add', key, record.slice(split + 1))
  }
}
