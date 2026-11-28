import crypto from 'node:crypto';
import path from 'node:path';

type Row = Record<string, unknown>;
type Transport = {
  rpc: (profile: string, method: string, params: Row, timeoutMs?: number) => Promise<unknown>;
  api: (profile: string, request: { path: string; timeoutMs?: number }) => Promise<unknown>;
};
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};

export function botChatTitle(projectId: string): string {
  return `Bot Chat · oxlyc:${crypto.createHash('sha256').update(projectId).digest('hex').slice(0, 20)}`;
}

function messageText(row: Row): string {
  if (row.role !== 'user' && row.role !== 'assistant') return '';
  const content = row.content ?? row.text;
  const text = typeof content === 'string' ? content : Array.isArray(content)
    ? content.map(part => record(part).text).filter(value => typeof value === 'string').join(' ') : '';
  // Director submissions append program context after the authored message.
  return text.split('\n\n--- Attached Context ---\n')[0].replace(/\s+/g, ' ').trim();
}

/** Read-only projection onto the same exact-title registry that a bot click opens.
 * All reads use the already running roster gateway with an explicit owner profile;
 * listing bots must never start a backend/agent for every bot or resume a session. */
export async function projectBotRoster(value: unknown, project: { id: string; dir: string }, gatewayProfile: string, transport: Transport): Promise<unknown> {
  const result = record(value);
  if (!Array.isArray(result.profiles)) return value;
  const title = botChatTitle(project.id);
  const profiles: Row[] = [];
  async function projectRow(value: unknown): Promise<Row> {
    const bot = record(value);
    // These global summaries cannot be used as fallback for project presentation.
    const projected = { ...bot, canonical_session: null as Row | null, last_session: null, worker_session: null };
    const name = String(bot.name || '');
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(name)) return projected;
    const listing = record(await transport.rpc(gatewayProfile, 'session.list', { profile: name, title }, 15_000));
    const session = (Array.isArray(listing.sessions) ? listing.sessions : [])
      .map(record).find(row => (row.root_title || row.title) === title);
    if (!session?.id) return projected;
    const id = String(session.id);
    const tip = String(session.resolved_id || id);
    const query = new URLSearchParams({ profile: name });
    const metadata = record(await transport.api(gatewayProfile, {
      path: `/api/sessions/${encodeURIComponent(tip)}?${query}`, timeoutMs: 15_000,
    }));
    if (metadata.id !== tip || (metadata.profile && metadata.profile !== name)) throw new Error(`BOT ${name} 摘要的会话归属不匹配`);
    if (metadata.cwd && path.resolve(String(metadata.cwd)).toLowerCase() !== path.resolve(project.dir).toLowerCase()) {
      throw new Error(`BOT ${name} 的聊天属于其他工作目录`);
    }
    let preview = '';
    let resolvedId = tip;
    let messageAt = 0;
    // Tool-only tails are common. Read bounded latest pages instead of loading
    // full transcripts, and never fall back to an unrelated/global preview.
    for (let offset = 0; offset < 500; offset += 50) {
      const page = record(await transport.api(gatewayProfile, {
        path: `/api/sessions/${encodeURIComponent(id)}/messages?${query}&limit=50&order=latest&offset=${offset}`, timeoutMs: 15_000,
      }));
      if (typeof page.session_id === 'string') resolvedId = page.session_id;
      const rows = (Array.isArray(page.messages) ? page.messages : []).map(record);
      const message = rows.slice().reverse().find(row => messageText(row));
      if (message) {
        const text = messageText(message);
        preview = text.length > 80 ? `${text.slice(0, 80)}...` : text;
        messageAt = Number(message.timestamp) || 0;
        break;
      }
      if (rows.length < 50) break;
    }
    projected.canonical_session = { ...session, id, resolved_id: resolvedId, title,
      root_title: title, preview,
      last_active: Math.max(messageAt, Number(metadata.last_activity_at || metadata.started_at) || 0),
    };
    return projected;
  }
  // Bound local DB/HTTP work even when a user has a large bot roster. Failure is
  // surfaced by the official query's error/retry UI; global data never paints.
  for (let offset = 0; offset < result.profiles.length; offset += 4) {
    profiles.push(...await Promise.all(result.profiles.slice(offset, offset + 4).map(projectRow)));
  }
  return { ...result, profiles };
}
