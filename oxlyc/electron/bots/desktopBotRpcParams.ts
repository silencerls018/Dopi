// These official UI operations must carry a session identity before the IPC
// bridge can check project ownership. Hermes validates their remaining fields.
const SESSION_REQUIRED = new Set([
  'prompt.cancel', 'prompt.resolve_unknown', 'prompt.steer_queued', 'prompt.replace_queued',
  'approval.received', 'session.events.since', 'message.react', 'subagent.tail',
]);

export function assertDesktopBotRpcParams(method: string, params: Record<string, unknown>, profile: string): void {
  const requireText = (key: string) => {
    if (typeof params[key] !== 'string' || !params[key].trim()) throw new Error(`BOT ${method}: ${key} required`);
  };
  if (SESSION_REQUIRED.has(method)) requireText('session_id');
  // A draft can reload its profile's MCP configuration without a live session.
  if (method === 'reload.mcp' && params.session_id !== undefined) requireText('session_id');
  if (method === 'groups.context' || method === 'groups.continue') {
    requireText('room_id');
    requireText(method === 'groups.context' ? 'event_id' : 'discussion_event_id');
  }
  if (method === 'cli.exec') {
    // The official profile editor uses CLI for these two settings. Never turn
    // its compatibility path into a general CLI or a profile-deletion bypass.
    const argv = params.argv;
    const valid = Array.isArray(argv) && argv.length === 5 && argv.every(arg => typeof arg === 'string')
      && ((argv[0] === 'profile' && argv[1] === 'describe' && argv[2] === profile && argv[3] === '--text')
        || (argv[0] === '--profile' && argv[1] === profile && argv[2] === 'config' && argv[3] === 'unset' && argv[4] === 'model'));
    if (!valid) throw new Error('BOT cli.exec 仅支持当前机器人的描述修改和清除模型覆盖');
  }
}
