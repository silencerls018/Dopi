import { sourceText } from '../i18n/uiText'
import type { CrewContractIssue, CrewKanbanTaskRow } from './crewContractTypes';

/** Locate creative fields that need director review after a department patch.
 * A CUT-local change affects only units containing that CUT; global lighting,
 * camera or continuity changes affect every unit. Never allow a whole result. */
export function finalReworkImpact(final: CrewKanbanTaskRow, parents: Map<string, CrewKanbanTaskRow>, issues: readonly CrewContractIssue[]): CrewContractIssue[] {
  const upstream = issues.filter(issue => parents.has(issue.taskId || '') && issue.path !== 'parent.result.status');
  if (!upstream.length) return [];
  const result = JSON.parse(final.result || '{}');
  const all = upstream.some(issue => !/^parent\.result\.cuts\[\d+\]\./.test(issue.path));
  const affectedCuts = new Set<string>();
  for (const issue of upstream) {
    const match = /^parent\.result\.cuts\[(\d+)\]/.exec(issue.path);
    if (!match) continue;
    const source = JSON.parse(parents.get(issue.taskId!)!.result || '{}');
    const cut = source.cuts?.[Number(match[1])]?.cut_id;
    if (typeof cut !== 'string') throw new Error('部门修补缺少 CUT id，不能猜测最终提示词影响范围');
    affectedCuts.add(cut);
  }
  const paths: string[] = [];
  if (result.schema === 'final-prompt/v1' && typeof result.prompt === 'string') paths.push('finalTask.result.prompt');
  else if (result.schema === 'final-video-prompts/v2') {
    for (const variant of ['15s', '30s']) {
      const units = result.variants?.[variant];
      if (!Array.isArray(units)) throw new Error('最终包缺少完整版本');
      units.forEach((unit: {shot_ids?: string[]; start_frame?: {shot_id: string}; end_frame?: {shot_id: string}}, index: number) => {
        const base = `finalTask.result.variants.${variant}[${index}]`;
        const startAffected = unit.start_frame && (all || affectedCuts.has(unit.start_frame.shot_id));
        const endAffected = unit.end_frame && (all || affectedCuts.has(unit.end_frame.shot_id));
        if (all || unit.shot_ids?.some(id => affectedCuts.has(id)) || startAffected || endAffected) paths.push(`${base}.prompt`);
        // A shared boundary also belongs to the next unit and possibly the
        // other variant. Permit its state text, never its source CUT or timing.
        if (startAffected) paths.push(`${base}.start_frame.state`);
        if (endAffected) paths.push(`${base}.end_frame.state`);
      });
    }
  }
  if (!paths.length) throw new Error('没有找到受影响的最终提示词字段，须导演统一检查方案');
  return paths.map(path => ({ code: 'upstream_prompt_review', taskId: final.id, path,
    message: sourceText('reviewThisUnitAgainstTheReplacementDepartmentalHandoff'), category: 'content', autoRework: true }));
}
