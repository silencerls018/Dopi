/** Shared by native BOT provisioning and the creation entry point. */
export function profileNameForRole(roleId: string): string {
  const aliases: Record<string, string> = { director: 'film-director', 'art-director': 'production-designer' };
  const requested = roleId.trim().toLowerCase();
  const canonical = aliases[requested] ?? requested;
  return canonical.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'role';
}
