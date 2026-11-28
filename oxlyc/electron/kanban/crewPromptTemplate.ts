import type { CrewContractIssue } from './crewContractTypes';
import { isAssetReferenceTag } from '../shared/assetReferenceName';

export const CREW_PROMPT_TEMPLATE = 'video-prompt-template/v2';
// Keep this instruction check aligned with crew_template.prose. A character
// called “导演” or a visible 摄影机 remains valid scene content.
export const CREW_TEMPLATE_PROSE_DEPENDENCY = /摄影指导|表演指导|美术指导|(?:根据|遵循|在)导演(?:的)?(?:基准|要求|设计)|承接(?:上|前)|上一镜|之前的表演/u;
export const crewTemplateProseHasDependency = (value: string): boolean =>
  CREW_TEMPLATE_PROSE_DEPENDENCY.test(value.replace(/“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"\n]*"/gu, ''));
type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec => value && typeof value === 'object' && !Array.isArray(value) ? value as Rec : {};
const rows = (value: unknown): Rec[] => Array.isArray(value) ? value.map(rec) : [];
const fail = (issues: CrewContractIssue[], taskId: string, path: string, message: string) =>
  issues.push({ code: 'creative_contract', taskId, path, message });
const warn = (issues: CrewContractIssue[], taskId: string, path: string, message: string, code = 'creative_style') =>
  issues.push({ code, taskId, path, message, severity: 'warning', autoRework: false });
export const hasCrewPromptTemplate = (brief: { prompt_template?: unknown }) => rec(brief.prompt_template).schema === CREW_PROMPT_TEMPLATE;
const required = (value: Rec, key: string, issues: CrewContractIssue[], taskId: string, path: string) => {
  if (typeof value[key] !== 'string' || !String(value[key]).trim()) fail(issues, taskId, `${path}.${key}`, '本栏目须由对应角色提供具体创作内容');
};
const authored = (value: Rec, key: string, issues: CrewContractIssue[], taskId: string, path: string) => {
  required(value, key, issues, taskId, path);
  if (typeof value[key] === 'string' && crewTemplateProseHasDependency(value[key])) {
    warn(issues, taskId, `${path}.${key}`, '本栏目含岗位关系或依赖上一镜的说明；保留最新交付并提醒');
  }
};

export function validateDirectorTemplate(brief: Rec, issues: CrewContractIssue[], taskId: string): void {
  const template = rec(brief.prompt_template), contexts = rows(template.contexts);
  if (template.schema !== CREW_PROMPT_TEMPLATE || !contexts.length) {
    fail(issues, taskId, 'brief.prompt_template', '新制作须由导演提供 video-prompt-template/v2 的独立剧情语境栏目');
    return;
  }
  const seen = new Set<unknown>();
  for (const [index, context] of contexts.entries()) {
    const path = `brief.prompt_template.contexts[${index}]`;
    required(context, 'context_id', issues, taskId, path);
    authored(context, 'scene_summary', issues, taskId, path);
    if (seen.has(context.context_id)) fail(issues, taskId, path + '.context_id', '导演语境标识须唯一');
    seen.add(context.context_id);
    if (!Array.isArray(context.cut_ids) || !context.cut_ids.length) fail(issues, taskId, path + '.cut_ids', '语境须明确所属叙事分镜');
    for (const [group, keys] of [
      ['environment', ['air_weather', 'scene_elements', 'foreground_layers']],
      ['spatial', ['positions', 'axis', 'eyelines']],
      ['sound', ['continuous_ambience']],
    ] as const) for (const key of keys) authored(rec(context[group]), key, issues, taskId, path + '.' + group);
    const references = rows(context.references), tags = new Set<unknown>();
    if (!references.length || !references.some(reference => /^(scene|environment|环境)$/i.test(String(reference.category)) || String(reference.category).includes('场景'))) {
      fail(issues, taskId, path + '.references', '场景参考必填；人物与道具按实际需要动态增减');
    }
    for (const [i, reference] of references.entries()) {
      const refPath = `${path}.references[${i}]`;
      for (const key of ['category', 'description']) required(reference, key, issues, taskId, refPath);
      if (typeof reference.description === 'string' && crewTemplateProseHasDependency(reference.description)) {
        warn(issues, taskId, refPath + '.description', '参考说明含岗位关系或依赖上一镜；保留最新交付并提醒');
      }
      if (typeof reference.tag !== 'string') fail(issues, taskId, refPath + '.tag', '未绑定素材用空字符串，实际引用填写真实素材名');
      if (reference.tag && (!isAssetReferenceTag(reference.tag) || reference.tag === '@首帧图片' || tags.has(reference.tag))) {
        fail(issues, taskId, refPath + '.tag', '参考须使用唯一真实资产名；首帧占位不属于资产清单');
      }
      if (reference.tag && Array.isArray(brief.missing_assets) && brief.missing_assets.some(item => String(item).includes(String(reference.tag)))) fail(issues, taskId, refPath + '.tag', '待制作素材不能冒充当前有效引用');
      if (reference.tag) tags.add(reference.tag);
    }
  }
  if (JSON.stringify(contexts.flatMap(context => context.cut_ids ?? [])) !== JSON.stringify(rows(brief.cut_plan).map(cut => cut.cut_id))) {
    fail(issues, taskId, 'brief.prompt_template.contexts', '导演语境须按顺序覆盖每个叙事分镜一次');
  }
}

export function validateTemplateUnit(brief: Rec, unit: Rec, issues: CrewContractIssue[], taskId: string, path: string): void {
  const context = rows(rec(brief.prompt_template).contexts).find(context => context.context_id === unit.context_id);
  const ids = Array.isArray(unit.shot_ids) ? unit.shot_ids : [];
  if (!context || !ids.length || ids.some(id => !Array.isArray(context.cut_ids) || !context.cut_ids.includes(id))) {
    fail(issues, taskId, path + '.context_id', '摄影分组须引用真实导演语境，不能跨语境或重写导演全局栏目');
  }
  if (Object.keys(unit).some(key => !['shot_ids', 'format_mode', 'context_id', 'split_reason'].includes(key))) warn(issues, taskId, path, '分组含额外栏目；组装继续使用导演全局栏目');
}

export function validateTemplateCamera(cut: Rec, issues: CrewContractIssue[], taskId: string, path: string): void {
  for (const key of ['optics', 'end_framing', 'framing', 'angle', 'focus', 'movement']) authored(rec(cut.camera), key, issues, taskId, path + '.camera');
  for (const key of ['lighting_effects', 'lighting', 'sound']) authored(cut, key, issues, taskId, path);
  for (const key of ['foreground', 'midground', 'background']) authored(rec(cut.layers), key, issues, taskId, path + '.layers');
}

export function validateTemplatePerformance(cut: Rec, issues: CrewContractIssue[], taskId: string, path: string): void {
  authored(cut, 'performance', issues, taskId, path);
  const performance = String(cut.performance ?? '');
  const quoted = [...performance.matchAll(/“([^”]*)”|‘([^’]*)’|「([^」]*)」|『([^』]*)』|"([^"\n]*)"/gu)].map(match => match.slice(1).find(Boolean));
  const expected = rows(cut.events).filter(event => event.dialogue).map(event => String(event.dialogue));
  for (const dialogue of new Set(expected)) {
    if (quoted.filter(line => line === dialogue).length !== expected.filter(line => line === dialogue).length) warn(issues, taskId, path + '.performance', '最新表演正文与事件台词或次数不同，保留正文并提醒', 'creative_difference');
  }
}
