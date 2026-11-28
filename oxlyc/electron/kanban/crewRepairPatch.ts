import { createHash } from 'node:crypto';
import { parseLegacyStoredObject } from './legacyStoredObject';
import type { CrewContractIssue, CrewKanbanTaskRow } from './crewContracts';

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function repairPointer(path: string): string | null {
  const match = /^(?:parent|finalTask)\.(result|metadata)(.+)$/.exec(path);
  if (!match) return null;
  const segments = match[2].match(/\.[A-Za-z0-9_][\w-]*|\[\d+\]/g);
  if (!segments || segments.join('') !== match[2]) return null;
  return '/' + [match[1], ...segments.map(s => s[0] === '.' ? s.slice(1) : s.slice(1, -1))].join('/');
}

/** A narrow allowlist; no guesswork about paths into prose or root task bodies. */
export function repairManifest(task: CrewKanbanTaskRow, issues: readonly CrewContractIssue[]) {
  if (!task.result) throw new Error(`修补基线缺失：${task.id}`);
  let result: unknown;
  try { result = JSON.parse(task.result); } catch { result = parseLegacyStoredObject(task.result); }
  if (!object(result)) throw new Error(`修补基线不是对象：${task.id}`);
  const run = task.runs?.at(-1) ?? task.latest_run;
  const rawMetadata = typeof run?.metadata === 'string' ? run.metadata : JSON.stringify(run?.metadata ?? {});
  const metadata = JSON.parse(rawMetadata) as unknown;
  if (!object(metadata)) throw new Error('修补基线 metadata 不是对象');
  const baseline = { result, metadata };
  const paths = [...new Set(issues.map(issue => repairPointer(issue.path)))];
  if (!paths.length || paths.some(p => !p)) throw new Error('错误位置不能安全转换为局部补丁');
  for (const pointer of paths as string[]) {
    const parts = pointer.slice(1).split('/');
    let parent: unknown = baseline;
    for (const part of parts.slice(0, -1)) {
      if (!parent || typeof parent !== 'object' || !Object.hasOwn(parent, part)) throw new Error(`修补路径不存在：${pointer}`);
      parent = (parent as Record<string, unknown>)[part];
    }
    if (!parent || typeof parent !== 'object') throw new Error(`修补路径不是结构化字段：${pointer}`);
    const current = (parent as Record<string, unknown>)[parts.at(-1)!];
    if (object(current)) throw new Error(`错误范围过宽，须定位到对象内的具体字段：${pointer}`);
    if (parts.includes('worker_session_id')) throw new Error('不得补写可信运行证据');
  }
  return {
    schema: 'crew-repair-scope/v1', source_task_id: task.id,
    source_result_hash: createHash('sha256').update(task.result).digest('hex'),
    source_metadata_hash: createHash('sha256').update(rawMetadata).digest('hex'),
    paths: paths as string[],
  };
}

export function repairInstructions(manifest: ReturnType<typeof repairManifest>): string[] {
  return [
    `crew-repair-scope/v1 ${JSON.stringify(manifest)}`,
    '这是局部补丁任务，不得重新生成全文。读取原任务对应字段，保留原有创作。',
    '通过 kanban_read_result 按 section 和 version 读取源字段及父任务；交付格式由插件处理，不得搜索应用源码、修改技能、编写转换脚本或反复调用 terminal。',
    'kanban_complete 的 result 只提交 {"schema":"crew-repair-patch/v1","changes":[{"path":"允许的路径","value":"修正值"}]}。删除对象字段用 {"path":"允许的路径","remove":true}。不得删除或插入数组元素。',
    '仅能修改 scope.paths 精确列出的位置；metadata 不另行提交，由程序保留并合并。程序会校验原版本、拒绝越界修改并合成完整结果。仍须通过最终验收，不得宣称补丁合并等于验收通过。',
  ];
}
