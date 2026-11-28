export type BotSessionOpenOptions = {
  profile?: string
  tabTitle?: string
  route?: { profile: string; targetProfile?: string }
  refreshInPlace?: boolean
}

/** A roster activity refresh may finish after a user has selected a group or
 * another BOT. It can refresh an existing transcript, never navigate or open
 * a closed session. Keep it outside the foreground navigation transaction. */
export function createBotSessionOpener(
  open: (stored: string, options: BotSessionOpenOptions) => Promise<void>,
  cached: (profile: string, stored: string) => { refresh(throwOnError: boolean): Promise<void> } | undefined,
  defaultProfile: () => string,
) {
  return async (stored: string, options: BotSessionOpenOptions): Promise<void> => {
    if (!options.refreshInPlace) return open(stored, options)
    const profile = options.route?.targetProfile || options.route?.profile || options.profile || defaultProfile()
    await cached(profile, stored)?.refresh(true)
  }
}
