import fs from 'node:fs';
import path from 'node:path';
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths';
import { projectDirById, resolveProjectRelativePath } from '../projects/repository';
import { atomicJson, digest, type CrewState } from './crewDeliveryStore';

export type DirectorHandoff = { synopsis: string; notes: string; source: { path: string; startLine?: number; endLine?: number }; sourceOrigin?: import('./crewWorkStore').WorkSource; analysis?: import('./crewAnalysis').DirectorAnalysis[] };
type SavedHandoff = { id: string; scope: CrewState['scope']; sources: CrewState['sources']; sceneText?: string; sourceError?: string };

export function readSavedHandoff(state: CrewState, dir: string, id: string): SavedHandoff {
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'handoffs', `${id}.json`), 'utf8')) as SavedHandoff;
  const { id: storedId, ...content } = saved;
  if (id !== storedId || digest(content) !== id || digest(saved.scope) !== digest(state.scope)) throw new Error('交接资料身份或内容不符');
  return saved;
}

/** Preserve exact user input without asking a model to retype it or changing the prompt. */
export function archiveDirectorInput(directory: string, sessionId: string, text: string): string | undefined {
  if (!text.trim()) return;
  const relative = `.oxlyc/crew-inputs/${digest([sessionId, text])}.txt`;
  const file = resolveWorkspaceRelativePath(directory, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try { fs.writeFileSync(file, text, { encoding: 'utf8', flag: 'wx' }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  return relative;
}

function page(text: string, params: Record<string, unknown>) {
  const offset = params.offset === undefined ? 0 : Number(params.offset);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > text.length) throw new Error('无效续读位置');
  const version = digest(text);
  if ((offset > 0 || params.version) && params.version !== version) throw new Error('资料版本已变化，请从第一页重新读取');
  const content = text.slice(offset, offset + 16_000), nextOffset = offset + content.length;
  return { content, offset, totalCharacters: text.length, version, complete: nextOffset === text.length, nextOffset: nextOffset === text.length ? null : nextOffset };
}

export function readCrewInput(params: Record<string, unknown>): unknown {
  const id = String(params.projectId || ''), root = projectDirById(id);
  if (!root) throw new Error('项目不存在');
  if (typeof params.path === 'string') {
    const file = resolveProjectRelativePath(id, params.path);
    if (!/\.(txt|md|markdown)$/i.test(file)) throw new Error('原文读取支持项目内文本文件；附件请使用其已有文本提取结果');
    return { path: params.path, ...page(fs.readFileSync(file, 'utf8'), params) };
  }
  const dir = resolveWorkspaceRelativePath(root, '.oxlyc/crew-inputs');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(file => /^[a-f0-9]{64}\.txt$/.test(file)) : [];
  return { inputs: files.map(file => {
    const full = resolveWorkspaceRelativePath(root, `.oxlyc/crew-inputs/${file}`);
    return { path: `.oxlyc/crew-inputs/${file}`, updatedAt: fs.statSync(full).mtimeMs, preview: fs.readFileSync(full, 'utf8').slice(0, 160) };
  }).sort((a, b) => b.updatedAt - a.updatedAt), note: '按当前任务选择原始输入，不把最近一条自动当成当前剧本；已有附件沿用原路径。' };
}

export function saveCrewHandoff(state: CrewState, dir: string, resolveSource = resolveProjectRelativePath): string {
  const saved: Omit<SavedHandoff, 'id'> = { scope: state.scope, sources: state.sources };
  const source = state.sources.director?.payload.handoff?.source;
  if (state.handoffId && /^[a-f0-9]{64}$/.test(state.handoffId)) {
    try {
      const previous = readSavedHandoff(state, dir, state.handoffId);
      if (digest(previous.sources.director ?? null) === digest(state.sources.director ?? null)) {
        if (previous.sceneText !== undefined) saved.sceneText = previous.sceneText;
        if (previous.sourceError !== undefined) saved.sourceError = previous.sourceError;
      }
    } catch { saved.sourceError = '先前固定版本的交接原文无法验证，请恢复原版本或明确提交修订；不能静默读取后来修改的剧本'; }
  }
  if (source && saved.sceneText === undefined && saved.sourceError === undefined) {
    try {
      const file = resolveSource(state.scope.projectId, source.path);
      if (!/\.(txt|md|markdown)$/i.test(file)) throw new Error('需引用可读取的本场文本');
      const original = fs.readFileSync(file, 'utf8');
      if (source.startLine === undefined && source.endLine === undefined) saved.sceneText = original;
      else {
        const lines = original.split(/\r?\n/), start = source.startLine ?? 1, end = source.endLine ?? lines.length;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end > lines.length) throw new Error('原文行范围不正确');
        saved.sceneText = lines.slice(start - 1, end).join('\n');
      }
    } catch { saved.sourceError = '本场原文未能读取，请核对项目内路径及行范围；不能以梗概代替本场准确依据'; }
  }
  const id = digest(saved), file = path.join(dir, 'handoffs', `${id}.json`);
  if (!fs.existsSync(file)) atomicJson(file, { id, ...saved });
  return id;
}

export function readCrewHandoff(state: CrewState, dir: string, params: Record<string, unknown>): unknown {
  const id = String(params.handoffId || state.handoffId || '');
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('本轮暂无交接引用，请读取原有正式成果；不要求旧轮次重新创作');
  const saved = readSavedHandoff(state, dir, id);
  const role = String(params.forRole || 'cinematography');
  if (!['director', 'acting', 'art', 'cinematography'].includes(role)) throw new Error('未知读取岗位');
  const director = saved.sources.director, payload = director?.payload;
  if (params.view === 'source') {
    const sourceLines = saved.sceneText?.split(/\r?\n/);
    const startLine = params.startLine === undefined ? 1 : Number(params.startLine);
    const endLine = params.endLine === undefined ? sourceLines?.length ?? 1 : Number(params.endLine);
    if (!Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) || startLine < 1 || endLine < startLine
      || (sourceLines && endLine > sourceLines.length)) throw new Error('无效原文行范围（行号相对于本场固定原文）');
    const content = sourceLines ? sourceLines.slice(startLine - 1, endLine).join('\n')
      : saved.sourceError ?? '未提供原文引用；需要核对时请补齐对应原文。';
    return { scope: saved.scope, handoffId: id, forRole: role, directorRevision: director?.revision,
      sourceAvailable: sourceLines !== undefined, sourceError: saved.sourceError,
      startLine, endLine, totalLines: sourceLines?.length ?? 0,
      ...page(content, params), note: '按需核对的固定版本原文；行号从本场第1行开始，续读保持相同行范围、handoffId 和 version。' };
  }
  const lines = ['# 剧情梗概', payload?.handoff?.synopsis || '旧成果未单列梗概，请依据完整导演成果。',
    '# 完整导演创作', payload?.handoff?.notes || '旧成果未单列导演阐述，以下为完整正式字段。',
    ...(payload?.handoff?.analysis ? ['# 原文依据与表达意图', JSON.stringify(payload.handoff.analysis, null, 2)] : []),
    '# 导演公共语境与完整分镜依据', JSON.stringify({ planVersion: payload?.planVersion, parentShotIds: payload?.parentShotIds,
      contexts: payload?.contexts, shotBriefs: payload?.shotBriefs, units: payload?.units }, null, 2)];
  if (role === 'director' || role === 'acting') lines.push('# 本场完整原文', saved.sceneText ?? saved.sourceError ?? '未提供原文引用；请获取本场准确原文，不以梗概代替。');
  if (role === 'cinematography' || role === 'director') lines.push('# 正式表演成果', JSON.stringify(saved.sources.acting || null, null, 2), '# 美术成果与资产设定', JSON.stringify(saved.sources.art || null, null, 2));
  return { scope: saved.scope, handoffId: id, forRole: role, directorRevision: director?.revision,
    actingRevision: saved.sources.acting?.revision, sourceAvailable: typeof saved.sceneText === 'string', sourceError: saved.sourceError,
    ...page(lines.join('\n\n'), params), note: '本引用固定版本；分页必须读至 complete=true。梗概不写入每条视频提示词。摄影默认依据完整岗位成果；用户修改涉及原文或发现信息缺失、矛盾时，用同一 handoffId 的 view=source 按需核对，可指定本场 startLine/endLine。' };
}
