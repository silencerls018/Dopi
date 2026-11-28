import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

type Rpc = (method: string, params: Record<string, unknown>) => Promise<unknown>;

/** Back up only the selected room in its owning project before native disband.
 * Hermes may prune retired room logs; a tombstone is not a history backup. */
export async function backupDesktopBotGroup(projectDir: string, profile: string, roomId: unknown, rpc: Rpc): Promise<void> {
  if (typeof roomId !== 'string' || !roomId.trim()) throw new Error('请选择要删除的群聊');
  const state = await rpc('groups.state', { room_id: roomId, include_disbanded: true }) as { room?: { room_id?: string } };
  if (state?.room?.room_id !== roomId) throw new Error('群聊身份不匹配，未执行删除');
  const events: Array<{ seq: number }> = [];
  let cursor = 0;
  for (;;) {
    const page = await rpc('groups.log', { room_id: roomId, include_disbanded: true, since_seq: cursor, limit: 100 }) as {
      events?: Array<{ seq: number }>; has_more?: boolean;
    };
    if (!Array.isArray(page?.events)) throw new Error('无法备份群聊记录，未执行删除');
    events.push(...page.events);
    if (!page.has_more) break;
    const next = page.events.at(-1)?.seq;
    if (typeof next !== 'number' || !Number.isSafeInteger(next) || next <= cursor) throw new Error('群聊记录分页异常，未执行删除');
    cursor = next;
  }
  const dir = path.join(projectDir, '.oxlyc', 'backups', 'hermes-groups');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${Date.now()}-${crypto.randomUUID()}.json`),
    JSON.stringify({ version: 1, savedAt: new Date().toISOString(), profile, roomId, state, events }, null, 2), { encoding: 'utf8', flag: 'wx' });
}
