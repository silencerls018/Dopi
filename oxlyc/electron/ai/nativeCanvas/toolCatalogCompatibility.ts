import { createHash } from 'node:crypto';
import type { CanvasMcpTool } from './mcpClient';
import { LEGACY_FIVE_CREATIVE_SKILL_TOOL } from './legacyFiveCreativeSkillTool';
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../shared/canvasAttachments';
import { canvasGenerationTargetDescription, generatedAssetReferenceSchema } from '../../shared/canvasAssistant';
import { DELETE_SUBPROJECTS_TOOL } from '../../shared/deleteSubprojectsTool';
import { botDramaAnalysisCatalog, DRAMA_ANALYSIS_TOOL, dramaAnalysisTool } from '../../shared/dramaAnalysisTool';
import { ASSET_PROMPT_REWRITE_TOOL, assetPromptRewriteTool, previousAssetPromptRewriteDescription } from '../../shared/assetPromptRewriteTool';
import { ORGANIZE_CANVAS_TOOL, organizeCanvasTool, previousOrganizeCanvasDescription } from '../../shared/organizeCanvasTool';
import { CANVAS_INTENT_TOOL } from '../../shared/canvasRequestIntent';
import { FIND_CANVAS_NODES_TOOL } from '../../shared/findCanvasNodesTool';
import { GENERATION_TASK_TOOL } from '../../shared/generationTaskTool';
import { SCENE_CANVAS_TOOL, sceneCanvasTool, sceneDescriptionBeforeShotPreparation } from '../../shared/sceneCanvasTool';
import { SCENE_BLOCKING_TOOL } from '../../shared/sceneBlockingTool';
import { legacySceneCanvasTool, sceneDescriptionBeforeShotBlocking, sceneDescriptionBeforeSubprojects } from './legacySceneCanvasTool';
import { VIDEO_ASSET_CATALOG_TOOL } from '../../shared/videoAssetCatalogTool';
import { shotModelAskDescription, shotModelPickerSchema } from '../../shared/shotModelPicker';

export const CREATIVE_SKILL_LOADER_TOOL = 'oxlyc_load_canvas_skill';
type HashFormat = 'canonical' | 'json';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(',')}}`;
  return JSON.stringify(value);
}

/** Keep each provider's existing hash serialization so saved histories retain their identity. */
export function nativeCanvasToolsHash(tools: CanvasMcpTool[], format: HashFormat = 'canonical'): string {
  const sorted = [...tools].sort((a, b) => a.name.localeCompare(b.name));
  return createHash('sha256').update(format === 'json' ? JSON.stringify(sorted) : canonical(sorted)).digest('hex');
}

const continuityFields = new Set(['baseBlockingFromVideoNodeId', 'reuseBlockingFromVideoNodeId', 'replaceBlockingResult', 'blockingCueOnly']);

function beforeGeneratedAssetReference(tool: CanvasMcpTool): CanvasMcpTool {
  if (tool.name !== 'oxlyc_generate') return tool;
  const properties = tool.inputSchema.properties as Record<string, unknown> | undefined;
  if (!properties?.assetReference || canonical(properties.assetReference) !== canonical(generatedAssetReferenceSchema)) return tool;
  const { assetReference: _assetReference, ...prior } = properties;
  return { ...tool, inputSchema: { ...tool.inputSchema, properties: prior } };
}

function beforeBoundGenerationTarget(tool: CanvasMcpTool): CanvasMcpTool {
  if (tool.name !== 'oxlyc_generate') return tool;
  const properties = tool.inputSchema.properties as Record<string, Record<string, unknown>> | undefined;
  const target = properties?.targetCanvasId;
  if (target?.description !== canvasGenerationTargetDescription) return tool;
  return { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...properties, targetCanvasId: {
    ...target, description: '逐镜站位图片草稿所在的本项目画布 ID，须一并传入该图 nodeId 和绑定的视频 blockingForVideoNodeId。',
  } } } };
}

// A saved tool catalog includes field descriptions. Restore only the two historical
// strings, keeping the provider's key order, every other schema field and all annotations.
const cueSchema = sceneCanvasTool.inputSchema.properties.drafts.items.properties.shotBlockingCue;
const continuityCue = '本镜实际出场者每人一项，线色各异。空镜传 actors: []。已有[场景与动作连续性]时，以原四行的出场时点、动作和道具状态为准。出场时的站位与朝向并入「空间与朝向」，移动后的落点 endPosition 并入「结束状态」。';
const priorCueDescriptions = [
  cueSchema.description,
  continuityCue + '在[素材引用]中，每张站位图以实际 @ 图片引用开头，紧接着写「这是人物站位参考图。仅参考人物的相对位置、朝向和走位。严禁在视频的任何一帧中展示本图或其局部，包括首帧、尾帧和转场。」保留线色与姓名对照和辅助标记禁止入画说明。无连续性段时沿用[素材引用]的站位说明。',
  continuityCue + '[素材引用]保留 @ 图、线色与姓名对照和辅助标记禁止入画说明。无连续性段时沿用[素材引用]的站位说明。',
  '把本镜实际出场者的姓名、线色和场地位置同步到视频 [素材引用]。每人一项，各用不同线色；空镜传 actors: []。走位时补 endPosition。',
];

function beforeShotCueGuidance(tool: CanvasMcpTool): CanvasMcpTool {
  if (tool.name !== SCENE_CANVAS_TOOL || tool.description !== sceneCanvasTool.description) return tool;
  const properties = tool.inputSchema.properties as Record<string, unknown> | undefined;
  const drafts = properties?.drafts as typeof sceneCanvasTool.inputSchema.properties.drafts | undefined;
  const fields = drafts?.items?.properties;
  const cue = fields?.shotBlockingCue;
  if (!drafts || !cue || !fields.newBlockingSpace || cue.properties?.appliesTo?.description !== cueSchema.properties.appliesTo.description) return tool;
  const index = priorCueDescriptions.indexOf(cue.description);
  if (index < 0 || index + 1 === priorCueDescriptions.length) return tool;
  const cueFields = index + 1 === priorCueDescriptions.length - 1
    ? { ...cue.properties, appliesTo: { ...cue.properties.appliesTo, description: '只在哪个动作或时段沿用，何时切出。' } }
    : cue.properties;
  const previous = { ...cue, description: priorCueDescriptions[index + 1], properties: cueFields };
  return { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...properties,
    drafts: { ...drafts, items: { ...drafts.items, properties: { ...fields, shotBlockingCue: previous } } },
  } } };
}

function beforeBlockingContinuity(tool: CanvasMcpTool): CanvasMcpTool {
  if (tool.name !== SCENE_CANVAS_TOOL) return tool;
  const properties = tool.inputSchema.properties as Record<string, unknown> | undefined;
  const drafts = properties?.drafts as typeof sceneCanvasTool.inputSchema.properties.drafts | undefined;
  const current = drafts?.items?.properties;
  if (!current || !Object.hasOwn(current, 'reuseBlockingFromVideoNodeId')) return tool;
  if (tool.description === sceneCanvasTool.description) {
    if (canonical(current.newBlockingSpace) !== canonical(sceneCanvasTool.inputSchema.properties.drafts.items.properties.newBlockingSpace)) return tool;
    const fields = Object.fromEntries(Object.entries(current).filter(([key]) => key !== 'newBlockingSpace'));
    return { ...tool, description: sceneDescriptionBeforeShotPreparation, inputSchema: { ...tool.inputSchema, properties: { ...properties,
      drafts: { ...drafts, items: { ...drafts.items, properties: fields } },
    } } };
  }
  let additions = continuityFields;
  if (Object.hasOwn(current, 'vendor')) {
    if (canonical(current.vendor) !== canonical(sceneCanvasTool.inputSchema.properties.drafts.items.properties.vendor)) return tool;
    additions = new Set(['vendor']);
  } else if (Object.hasOwn(current, 'shotBlockingEndpoints')) {
    additions = new Set(['shotBlockingEndpoints']);
  }
  const fields = Object.fromEntries(Object.entries(current).filter(([key]) => !additions.has(key)));
  return { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...properties,
    drafts: { ...drafts, items: { ...drafts.items, properties: fields } },
  } } };
}

function beforeShotBlocking(tool: CanvasMcpTool): CanvasMcpTool {
  const properties = tool.inputSchema.properties as Record<string, unknown> | undefined;
  if (!properties) return tool;
  if (tool.name === 'oxlyc_generate' && 'blockingForVideoNodeId' in properties) {
    const { targetCanvasId: _targetCanvasId, blockingForVideoNodeId: _blockingForVideoNodeId, params: _params, ...previous } = properties;
    return { ...tool, inputSchema: { ...tool.inputSchema, properties: previous } };
  }
  if (tool.name !== SCENE_CANVAS_TOOL || !('afterScene' in properties)) return tool;
  const { afterScene: _afterScene, ...previous } = properties;
  const drafts = previous.drafts as typeof sceneCanvasTool.inputSchema.properties.drafts | undefined;
  if (!drafts?.items?.properties?.blockingForVideoNodeId || !previous.offset || typeof previous.offset !== 'object') return tool;
  const fields = Object.fromEntries(Object.entries(drafts.items.properties)
    .filter(([key]) => key !== 'blockingForVideoNodeId' && key !== 'shotBlockingCue'));
  const { description: _description, ...offset } = previous.offset as typeof sceneCanvasTool.inputSchema.properties.offset;
  return { ...tool, description: sceneDescriptionBeforeShotBlocking, inputSchema: { ...tool.inputSchema, properties: {
    ...previous, offset, drafts: { ...drafts, items: { ...drafts.items, properties: fields } },
  } } };
}

/** Only the recorded canvas additions are compatible. A Codex thread cannot replace
 * persisted dynamicTools, so return exactly the new/replaced tools for its scoped relay.
 * Every other tool, including descriptions/annotations, must match the saved hash. */
export function nativeCanvasToolCatalogUpgrade(tools: CanvasMcpTool[], savedHash: string, format: HashFormat = 'canonical'):
  { relayTools: CanvasMcpTool[] } | null {
  if (!/^[a-f0-9]{64}$/.test(savedHash) || new Set(tools.map(tool => tool.name)).size !== tools.length) return null;
  const search = catalogHistorySearch(savedHash, format);
  if (search.matches(tools)) return null;
  const rewrite = tools.find(tool => tool.name === ASSET_PROMPT_REWRITE_TOOL);
  if (rewrite?.description === assetPromptRewriteTool.description &&
      canonical(rewrite.inputSchema) === canonical(assetPromptRewriteTool.inputSchema)) {
    const { rules: _rules, promptView: _view, ...properties } = assetPromptRewriteTool.inputSchema.properties;
    const previous = tools.map(tool => tool === rewrite ? { ...rewrite, description: previousAssetPromptRewriteDescription,
      inputSchema: { ...rewrite.inputSchema, properties } } : tool);
    if (search.matches(previous)) return { relayTools: [rewrite] };
  }
  const analysis = tools.find(tool => tool.name === DRAMA_ANALYSIS_TOOL);
  if (analysis?.description === dramaAnalysisTool.description
    && canonical(analysis.inputSchema) === canonical(dramaAnalysisTool.inputSchema)) {
    const previous = tools.map(tool => tool === analysis ? { ...analysis, ...botDramaAnalysisCatalog } : tool);
    if (search.matches(previous)) return { relayTools: [analysis] };
    const earlier = nativeCanvasToolCatalogUpgrade(previous, savedHash, format);
    if (earlier) return { relayTools: [analysis, ...earlier.relayTools.filter(tool => tool.name !== analysis.name)] };
  }
  const ask = tools.find(tool => tool.name === 'oxlyc_ask_user' && tool.description === shotModelAskDescription);
  const fields = ask?.inputSchema.properties as Record<string, unknown> | undefined;
  if (ask && fields?.shotModelPicker && canonical(fields.shotModelPicker) === canonical(shotModelPickerSchema)
    && Array.isArray(ask.inputSchema.required) && !ask.inputSchema.required.includes('options')) {
    const { shotModelPicker: _picker, ...properties } = fields;
    const previous = tools.map(tool => tool !== ask ? tool : { ...ask,
      description: '需要用户选择时，在聊天中显示 2–6 个可点击选项，也允许自由输入。首次选择站位模型时，即使只有一个可用模型，也要提供该模型和稍后选择。显示后等待用户回答。',
      inputSchema: { ...ask.inputSchema, properties, required: [...ask.inputSchema.required as string[], 'options'] },
    });
    if (search.matches(previous)) return { relayTools: [ask] };
    const earlier = nativeCanvasToolCatalogUpgrade(previous, savedHash, format);
    if (earlier) return { relayTools: [ask, ...earlier.relayTools.filter(tool => tool.name !== ask.name)] };
  }
  // These optional additions shipped after the schema migrations below. Match
  // their scoped flat registrations before looking through the older catalogs.
  const variants: Array<{ tools: CanvasMcpTool[]; added: CanvasMcpTool[] }> = [{ tools, added: [] }];
  for (const name of [CANVAS_INTENT_TOOL, ASSET_PROMPT_REWRITE_TOOL, ORGANIZE_CANVAS_TOOL, FIND_CANVAS_NODES_TOOL, GENERATION_TASK_TOOL]) {
    const addition = tools.find(tool => tool.name === name);
    if (!addition) continue;
    for (const prior of [...variants]) {
      const before = prior.tools.filter(tool => tool !== addition);
      const added = [...prior.added, addition];
      if (search.matches(before)) return { relayTools: added };
      variants.push({ tools: before, added });
    }
  }
  // Older flat Codex tools omit projectId (bound by the host). A saved registration
  // accepted no mode. Relay the new tool only for that exact historical fingerprint.
  const organize = tools.find(tool => tool.name === ORGANIZE_CANVAS_TOOL);
  const scopedSchema = { ...organizeCanvasTool.inputSchema, properties: { mode: organizeCanvasTool.inputSchema.properties.mode } };
  if (organize?.description === organizeCanvasTool.description && canonical(organize.inputSchema) === canonical(scopedSchema)) {
    const previous = { ...organize, description: previousOrganizeCanvasDescription,
      inputSchema: { ...organize.inputSchema, properties: {} } };
    for (const variant of variants) {
      if (!variant.tools.includes(organize)) continue;
      if (search.matches(variant.tools.map(tool => tool === organize ? previous : tool))) {
        return { relayTools: [...variant.added, organize] };
      }
    }
  }
  const oldest = variants[variants.length - 1];
  const earlier = catalogUpgrade(oldest.tools, search);
  return earlier && { relayTools: [...earlier.relayTools, ...oldest.added] };
}

// Independent additions can reach the same historical catalog in many orders. Hash
// each distinct candidate once per resume and visit it once per migration stage.
function catalogHistorySearch(savedHash: string, format: HashFormat) {
  const fragments = new WeakMap<CanvasMcpTool, string>();
  const fragmentIds = new Map<string, number>();
  const candidates = new Map<string, string>();
  const hash = (tools: CanvasMcpTool[]) => {
    const entries = [...tools].sort((a, b) => a.name.localeCompare(b.name)).map(tool => {
      let json = fragments.get(tool);
      if (json === undefined) {
        json = format === 'json' ? JSON.stringify(tool) : canonical(tool);
        fragments.set(tool, json);
        if (!fragmentIds.has(json)) fragmentIds.set(json, fragmentIds.size);
      }
      return json;
    });
    const key = entries.map(json => fragmentIds.get(json)).join(',');
    let digest = candidates.get(key);
    if (digest === undefined) {
      digest = createHash('sha256').update('[' + entries.join(',') + ']').digest('hex');
      candidates.set(key, digest);
    }
    return digest;
  };
  const current = new Set<string>(), previous = new Set<string>();
  const firstVisit = (tools: CanvasMcpTool[], visited: Set<string>) => {
    const digest = hash(tools);
    if (visited.has(digest)) return false;
    visited.add(digest);
    return true;
  };
  return { matches: (tools: CanvasMcpTool[]) => hash(tools) === savedHash,
    visit: (tools: CanvasMcpTool[]) => firstVisit(tools, current),
    visitPrevious: (tools: CanvasMcpTool[]) => firstVisit(tools, previous) };
}

function catalogUpgrade(tools: CanvasMcpTool[], search: ReturnType<typeof catalogHistorySearch>): { relayTools: CanvasMcpTool[] } | null {
  if (!search.visit(tools)) return null;
  for (const previousVersion of [beforeShotCueGuidance, beforeGeneratedAssetReference, beforeBoundGenerationTarget, beforeBlockingContinuity]) {
    const before = tools.map(previousVersion);
    const changedTool = tools.find((tool, index) => tool !== before[index]);
    if (!changedTool) continue;
    if (search.matches(before)) return { relayTools: [changedTool] };
    const earlier = catalogUpgrade(before, search);
    if (earlier) {
      const names = new Set([changedTool, ...earlier.relayTools].map(tool => tool.name));
      return { relayTools: tools.filter(tool => names.has(tool.name)) };
    }
  }
  const previousShots = tools.map(beforeShotBlocking);
  const changedShots = tools.filter((tool, index) => previousShots[index] !== tool);
  if (changedShots.length) {
    if (search.matches(previousShots)) return { relayTools: changedShots };
    const earlier = catalogUpgrade(previousShots, search);
    if (earlier) {
      const names = new Set([...changedShots, ...earlier.relayTools].map(tool => tool.name));
      return { relayTools: tools.filter(tool => names.has(tool.name)) };
    }
  }
  const batch = tools.find(tool => tool.name === DELETE_SUBPROJECTS_TOOL);
  const remove = tools.find(tool => tool.name === 'oxlyc_delete_nodes');
  if (batch && remove && Object.hasOwn(remove.inputSchema.properties || {}, 'targetCanvasId')) {
    const properties = Object.fromEntries(Object.entries(remove.inputSchema.properties as Record<string, unknown>).filter(([key]) => key !== 'targetCanvasId'));
    const before = tools.filter(tool => tool !== batch).map(tool => tool === remove ? { ...tool, inputSchema: { ...tool.inputSchema, properties } } : tool);
    if (search.matches(before)) return { relayTools: [remove, batch] };
    const earlier = catalogUpgrade(before, search);
    if (earlier) return { relayTools: [...earlier.relayTools, remove, batch] };
  }
  const edits = tools.filter(tool => tool.name === 'oxlyc_read_canvas' || tool.name === 'oxlyc_set_node_prompt');
  // Earlier chats advertised neither target selector nor a version on prompt writes.
  // Retain every other schema field, annotation and description when verifying the saved catalog.
  const beforeTargeting = edits.length === 2 && edits.every(tool => {
    const properties = tool.inputSchema.properties as Record<string, { type?: string }> | undefined;
    return properties?.targetCanvasId?.type === 'string' && (tool.name === 'oxlyc_read_canvas' || properties.version?.type === 'string');
  });
  if (beforeTargeting) {
    const previous = tools.map(tool => {
      if (!edits.includes(tool)) return tool;
      const properties = Object.fromEntries(Object.entries(tool.inputSchema.properties as Record<string, unknown>)
        .filter(([key]) => key !== 'targetCanvasId' && !(key === 'version' && tool.name === 'oxlyc_set_node_prompt')));
      return { ...tool, inputSchema: { ...tool.inputSchema, properties } };
    });
    if (search.matches(previous)) return { relayTools: edits };
    const earlier = previousCatalogUpgrade(previous, search);
    if (earlier) return { relayTools: [...edits, ...earlier.relayTools] };
  }
  return previousCatalogUpgrade(tools, search);
}

function previousCatalogUpgrade(tools: CanvasMcpTool[], search: ReturnType<typeof catalogHistorySearch>): { relayTools: CanvasMcpTool[] } | null {
  if (!search.visitPrevious(tools)) return null;
  const loader = tools.find(tool => tool.name === CREATIVE_SKILL_LOADER_TOOL);
  if (!loader) return null;
  const scene = tools.find(tool => tool.name === SCENE_CANVAS_TOOL);
  if (scene && (scene.description === sceneCanvasTool.description || scene.description === sceneDescriptionBeforeShotPreparation || scene.description === sceneDescriptionBeforeShotBlocking)) {
    const previous = tools.map(tool => tool === scene ? { ...tool, description: sceneDescriptionBeforeSubprojects } : tool);
    if (search.matches(previous)) return { relayTools: [scene] };
  }
  if (scene && canonical(scene) !== canonical(legacySceneCanvasTool)) {
    const legacy = tools.map(tool => tool === scene ? legacySceneCanvasTool : tool);
    if (search.matches(legacy)) return { relayTools: [scene] };
  }
  for (const name of [SCENE_BLOCKING_TOOL, VIDEO_ASSET_CATALOG_TOOL, SCENE_CANVAS_TOOL, DRAMA_ANALYSIS_TOOL]) {
    const addition = tools.find(tool => tool.name === name);
    if (!addition) continue;
    const before = tools.filter(tool => tool !== addition);
    if (search.matches(before)) return { relayTools: [addition] };
    const earlier = previousCatalogUpgrade(before, search);
    if (earlier) return { relayTools: [...earlier.relayTools, addition] };
  }
  const attachment = tools.find(tool => tool.name === CANVAS_CHAT_ATTACHMENT_TOOL);
  const withoutAttachment = tools.filter(tool => tool.name !== CANVAS_CHAT_ATTACHMENT_TOOL);
  if (attachment && search.matches(withoutAttachment)) return { relayTools: [attachment] };
  const previous = withoutAttachment.filter(tool => tool.name !== CREATIVE_SKILL_LOADER_TOOL);
  if (search.matches(previous) || search.matches([...previous, LEGACY_FIVE_CREATIVE_SKILL_TOOL])) {
    return { relayTools: [loader, ...(attachment ? [attachment] : [])] };
  }
  return null;
}

/** Qoder and Doubao refresh their complete scoped catalog when resuming. */
export function isCreativeSkillCatalogUpgrade(tools: CanvasMcpTool[], savedHash: string, format: HashFormat = 'canonical'): boolean {
  return nativeCanvasToolCatalogUpgrade(tools, savedHash, format) !== null;
}
