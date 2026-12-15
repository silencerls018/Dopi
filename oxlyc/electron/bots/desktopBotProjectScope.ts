import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hermesRoot, hermesProfileHome } from '../ai/hermes/hermesHome';
import { persistProjectBoardBinding } from '../ai/hermes/projectBoardBinding';
import { ensureProjectScopePlugin } from '../ai/hermes/projectScopePlugin';
import { projectBoardId } from '../kanban/projectBoard';

export type BotProjectScope = { id: string; dir: string; storage: string; home?: string };
type Row = Record<string, unknown>;
type Api = (profile: string, request: { path: string; method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown }, scope: BotProjectScope) => Promise<unknown>;
export { PROJECT_SCOPE_PLUGIN } from '../ai/hermes/projectScopePlugin';
const CREW = new Set(['oxlyc', 'film-director', 'gaffer', 'cinematographer', 'production-designer', 'screenwriter', 'storyboard-artist']);
const normalized = (dir: string) => {
  const resolved = path.resolve(dir);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};
export const sameBotProjectDirectory = (dir: unknown, scope: BotProjectScope) => typeof dir === 'string' && Boolean(dir) && normalized(dir) === normalized(scope.dir);

/** Only app-owned routing; no persona, skills, native code or creative workflow changes. */
export function ensureDesktopProjectScopePlugin(profile: string): void {
  if (!CREW.has(profile)) return;
  ensureProjectScopePlugin(hermesProfileHome(profile));
}

export class DesktopBotProjectScope {
  private readonly sessions = new Map<string, { projectId: string; dir: string }>();
  constructor(private readonly api: Api) {}
  private key(profile: string, id: string): string { return JSON.stringify([profile, id]); }

  bind(profile: string, id: string, scope: BotProjectScope): void {
    if (!id) return;
    const key = this.key(profile, id);
    const previous = this.sessions.get(key);
    if (previous && (previous.projectId !== scope.id || normalized(previous.dir) !== normalized(scope.dir))) {
      throw new Error('该 BOT 会话属于其他项目，请在原项目中打开');
    }
    if (!scope.home) persistProjectBoardBinding({ input: '', sessionId: id, sessionKey: id, projectId: scope.id,
      workingDirectory: scope.dir, kanbanBoard: projectBoardId(scope.id) });
    // Native compression creates descendants. A trusted workspace binding lets
    // the scope plugin follow persisted cwd without changing Hermes' lifecycle.
    const directory = path.join(scope.home || hermesRoot(), 'oxlyc/project-workspaces');
    fs.mkdirSync(directory, { recursive: true });
    const file = path.join(directory, `${crypto.createHash('sha256').update(normalized(scope.dir)).digest('hex')}.json`);
    const value = { projectId: scope.id, directory: scope.dir, boardId: projectBoardId(scope.id) };
    if (fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as typeof value;
      if (saved.projectId !== scope.id || normalized(saved.directory) !== normalized(scope.dir)) throw new Error('项目工作目录已绑定其他项目');
    } else fs.writeFileSync(file, JSON.stringify(value), { flag: 'wx' });
    this.sessions.set(key, { projectId: scope.id, dir: scope.dir });
  }

  owns(profile: string, id: string, projectId: string): boolean {
    return this.sessions.get(this.key(profile, id))?.projectId === projectId;
  }

  async assert(profile: string, id: string, scope: BotProjectScope, allowMissing = false): Promise<void> {
    if (!id) return;
    const known = this.sessions.get(this.key(profile, id));
    if (known) {
      if (known.projectId !== scope.id) throw new Error('该 BOT 会话属于其他项目，请在原项目中打开');
      if (normalized(known.dir) === normalized(scope.dir)) return;
      // The folder moved. Revalidate against the session in the project's current home.
      this.sessions.delete(this.key(profile, id));
    }
    let metadata: Row;
    try { metadata = await this.api(profile, { path: `/api/sessions/${encodeURIComponent(id)}?profile=${encodeURIComponent(profile)}` }, scope) as Row; }
    catch (error) {
      if (allowMissing && /(?:404|not found|不存在|Session not found)/i.test(String(error))) return;
      throw error;
    }
    if (!metadata?.cwd) {
      if (allowMissing) return; // Resume materializes a lazy native session, then validates its cwd.
      throw new Error('无法确定 BOT 会话的项目归属，未发送消息');
    }
    if (!sameBotProjectDirectory(metadata.cwd, scope)) throw new Error('该 BOT 会话属于其他项目，请在原项目中打开');
    this.bind(profile, id, scope);
  }

  async filterSessions(value: unknown, profile: string, scope: BotProjectScope): Promise<unknown> {
    if (!value || typeof value !== 'object') return value;
    const container = value as Row;
    const rows = Array.isArray(value) ? value : container.sessions;
    if (!Array.isArray(rows)) return value;
    const selected: unknown[] = [];
    // Native listings omit cwd; use native metadata rather than guessing from titles.
    for (let offset = 0; offset < rows.length; offset += 8) {
      const batch = await Promise.all(rows.slice(offset, offset + 8).map(async row => {
        const item = row as Row;
        const owner = profile === 'all' ? String(item.profile || '') : profile;
        if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(owner) || owner === 'all') return null;
        const id = String(item.resolved_id || item.id || item.session_id || '');
        if (!id) return null;
        try {
          await this.assert(owner, id, scope);
          const root = String(item.id || item.session_id || '');
          if (root) this.bind(owner, root, scope);
          return row;
        } catch (error) {
          if (/其他项目|未发送消息|404|not found/i.test(String(error))) return null;
          throw error;
        }
      }));
      selected.push(...batch.filter(item => item !== null));
    }
    return Array.isArray(value) ? selected : { ...container, sessions: selected, ...(typeof container.count === 'number' ? { count: selected.length } : {}) };
  }
}
