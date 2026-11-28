import { ensureBuiltinBotProfiles } from './botProfileStore';
import { registerDesktopBotIpc } from './desktopBotIpc';

/** The official Hermes desktop owns BOT management, sessions and scheduling. */
export function registerBotIpc(): void {
  ensureBuiltinBotProfiles();
  registerDesktopBotIpc();
}
