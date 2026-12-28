import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CREATIVE_SKILL_LOADER_TOOL, isCreativeSkillCatalogUpgrade, nativeCanvasToolCatalogUpgrade, nativeCanvasToolsHash } from './toolCatalogCompatibility';
import { LEGACY_FIVE_CREATIVE_SKILL_TOOL } from './legacyFiveCreativeSkillTool';
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../shared/canvasAttachments';
import { canvasGenerationTargetDescription, generatedAssetReferenceSchema } from '../../shared/canvasAssistant';
import { DELETE_SUBPROJECTS_TOOL } from '../../shared/deleteSubprojectsTool';
import { botDramaAnalysisCatalog, DRAMA_ANALYSIS_TOOL, dramaAnalysisTool } from '../../shared/dramaAnalysisTool';
import { ASSET_PROMPT_REWRITE_TOOL, assetPromptRewriteTool, previousAssetPromptRewriteDescription } from '../../shared/assetPromptRewriteTool';
import { ORGANIZE_CANVAS_TOOL, organizeCanvasTool } from '../../shared/organizeCanvasTool';
import { FIND_CANVAS_NODES_TOOL } from '../../shared/findCanvasNodesTool';
import { SCENE_CANVAS_TOOL, sceneCanvasTool, sceneDescriptionBeforeShotPreparation } from '../../shared/sceneCanvasTool';
import { legacySceneCanvasTool, sceneDescriptionBeforeShotBlocking, sceneDescriptionBeforeSubprojects } from './legacySceneCanvasTool';
import { SCENE_BLOCKING_TOOL } from '../../shared/sceneBlockingTool';
import { VIDEO_ASSET_CATALOG_TOOL } from '../../shared/videoAssetCatalogTool';
import { shotModelAskDescription, shotModelPickerSchema } from '../../shared/shotModelPicker';

const original = [{ name: 'oxlyc_read_canvas', description: 'Read', inputSchema: { type: 'object' } }];
it.each(['canonical', 'json'] as const)('restores an existing %s catalog when generation recovery is added', format => {
  const recovery = { name: 'oxlyc_generation_task', inputSchema: { type: 'object' } };
  const saved = nativeCanvasToolsHash(original, format);
  expect(nativeCanvasToolCatalogUpgrade([...original, recovery], saved, format)).toEqual({ relayTools: [recovery] });
});
const loader = { name: CREATIVE_SKILL_LOADER_TOOL, inputSchema: { type: 'object' } };
const attachment = { name: CANVAS_CHAT_ATTACHMENT_TOOL, description: 'Read attached data only',
  inputSchema: { type: 'object', properties: { attachmentId: { type: 'string' } }, required: ['attachmentId'], additionalProperties: false },
  annotations: { readOnlyHint: true } };

describe('creative Skill catalog migration', () => {
  it.each(['canonical', 'json'] as const)('restores the prior asset writing catalog with exact readback (%s)', format => {
    const { name, description, inputSchema } = assetPromptRewriteTool;
    const { rules: _rules, promptView: _view, ...properties } = inputSchema.properties;
    const current = { name, description, inputSchema };
    const old = { name, description: previousAssetPromptRewriteDescription, inputSchema: { ...inputSchema, properties } };
    const saved = nativeCanvasToolsHash([...original, old], format);
    expect(nativeCanvasToolCatalogUpgrade([...original, current], saved, format)).toEqual({ relayTools: [current] });
    expect(nativeCanvasToolCatalogUpgrade([...original, { ...current, description: 'other' }], saved, format)).toBeNull();
  });
  it.each(['canonical','json'] as const)('relays publication only for the original flat analysis catalog (%s)', format => {
    const { name, description, inputSchema } = dramaAnalysisTool;
    const latest = { name, description, inputSchema };
    const saved = nativeCanvasToolsHash([...original, botDramaAnalysisCatalog], format);
    expect(nativeCanvasToolCatalogUpgrade([...original, latest], saved, format)).toEqual({ relayTools: [latest] });
    expect(nativeCanvasToolCatalogUpgrade([...original, { ...latest, description: 'other' }], saved, format)).toBeNull();
    expect(nativeCanvasToolCatalogUpgrade([...original, { ...latest, inputSchema: { ...inputSchema, required: [] } }], saved, format)).toBeNull();
    expect(nativeCanvasToolCatalogUpgrade([{ ...original[0], description: 'other' }, latest], saved, format)).toBeNull();
  });
  it.each(['canonical','json'] as const)('keeps the old flat question catalog and relays the trusted picker (%s)', format => {
    const fields = {question:{type:'string'},options:{type:'array',maxItems:6}};
    const prior = {name:'oxlyc_ask_user',description:'需要用户选择时，在聊天中显示 2–6 个可点击选项，也允许自由输入。首次选择站位模型时，即使只有一个可用模型，也要提供该模型和稍后选择。显示后等待用户回答。',
      inputSchema:{type:'object',properties:fields,required:['question','options']}};
    const latest = {...prior,description:shotModelAskDescription,inputSchema:{...prior.inputSchema,
      properties:{question:fields.question,shotModelPicker:shotModelPickerSchema,options:fields.options},required:['question']}};
    expect(nativeCanvasToolCatalogUpgrade([latest],nativeCanvasToolsHash([prior], format), format)).toEqual({relayTools:[latest]});
    expect(nativeCanvasToolCatalogUpgrade([latest],nativeCanvasToolsHash([{...prior,description:'other'}],format),format)).toBeNull();
  });
  it.each(['canonical', 'json'] as const)('retains existing chats when generation gains prompt references (%s)', format => {
    const prior = { name: 'oxlyc_generate', inputSchema: { properties: { intent: { type: 'string' } } } };
    const updated = { ...prior, inputSchema: { properties: { ...prior.inputSchema.properties, assetReference: generatedAssetReferenceSchema } } };
    expect(nativeCanvasToolCatalogUpgrade([updated], nativeCanvasToolsHash([prior], format), format)).toEqual({ relayTools: [updated] });
  });
  it.each([
    ['canonical','93b8efd65ccb75b2d00ca3420652ebdd4415c4b5d522c668ec8f03b358c6fbd3'],
    ['json','41b7b08a1e4183b6587f35ca88885095fb25613f85aa481bce4a28563f890b28'],
    ['canonical','47ef3e9676423ce0c5743604c691b2f3cf6d954f17557ab6ec442c84fc5f7b5f'],
    ['json','6542b725b6e2cae093a6a3b7ef4c0510ec555d6ba9745ea4aad470dd10fd329a'],
    ['canonical','306b1fe3459643c0b3e041707ec52376f38df7fd3f089d21e3f6fe4957194777'],
    ['json','2c87f029837edd19e5b8f86ae1f453e67a1028d13c78bd2c428bdb6188b88c85'],
  ] as const)('relays only the recorded scene cue text changes (%s, %s)', (format, savedHash) => {
    const { projectId: _projectId, ...properties } = structuredClone(sceneCanvasTool.inputSchema.properties);
    const scene = { name: SCENE_CANVAS_TOOL, description: sceneCanvasTool.description, inputSchema: { ...sceneCanvasTool.inputSchema, properties } };
    expect(nativeCanvasToolCatalogUpgrade([scene], savedHash, format)).toEqual({ relayTools: [scene] });
    const altered = { ...scene, annotations: { readOnlyHint: true } };
    expect(nativeCanvasToolCatalogUpgrade([altered], savedHash, format)).toBeNull();
    Object.assign(properties.drafts.items.properties.shotBlockingCue.properties.appliesTo, { description: 'custom' });
    expect(nativeCanvasToolCatalogUpgrade([scene], savedHash, format)).toBeNull();
  });
  it.each([['canonical','01d0771fed356e9aea23d07a6c94333c66448b4bdb8f7e85a6432bd0aa28791b'],
    ['json','fa647d437c5bbd87b87b735c7710c351e26dc463cdb7b3e22067a58f0b3af48f']] as const)(
    'upgrades the exact pre-planning scene tool when the assistant resumes (%s)', (format, savedHash) => {
      const { projectId: _projectId, ...properties } = sceneCanvasTool.inputSchema.properties;
      const scene={name:SCENE_CANVAS_TOOL,description:sceneCanvasTool.description,inputSchema:{...sceneCanvasTool.inputSchema,properties}};
      expect(nativeCanvasToolCatalogUpgrade([scene],savedHash,format)).toEqual({relayTools:[scene]});
      expect(nativeCanvasToolCatalogUpgrade([{...scene,inputSchema:{...scene.inputSchema,required:['other']}}],savedHash,format)).toBeNull();
    });
  it.each([['canonical','a062ecf4d2a13b282e1795e597b61567639bc2738c0a8ecb19de932125df07b6'],
    ['json','e6b1d7886564805f134b36634ce3a3955d6167b03ff800be425cee2f861eb9ed']] as const)(
    'relays the scoped scene tool for its exact saved pre-vendor fingerprint (%s)', (format, savedHash) => {
      const { projectId: _projectId, ...properties } = sceneCanvasTool.inputSchema.properties;
      const scene={name:SCENE_CANVAS_TOOL,description:sceneCanvasTool.description,inputSchema:{...sceneCanvasTool.inputSchema,properties}};
      expect(nativeCanvasToolCatalogUpgrade([scene],savedHash,format)).toEqual({relayTools:[scene]});
      expect(nativeCanvasToolCatalogUpgrade([{...scene,description:'other'}],savedHash,format)).toBeNull();
    });
  it.each(['canonical', 'json'] as const)('resumes existing chats after clarifying the bound generation target (%s)', format => {
    const generate = (description: string) => ({ name: 'oxlyc_generate', inputSchema: { properties: { targetCanvasId: { type: 'string', description } } } });
    const current = generate(canvasGenerationTargetDescription);
    const previous = generate('逐镜站位图片草稿所在的本项目画布 ID，须一并传入该图 nodeId 和绑定的视频 blockingForVideoNodeId。');
    expect(nativeCanvasToolCatalogUpgrade([current], nativeCanvasToolsHash([previous], format), format)).toEqual({ relayTools: [current] });
    expect(nativeCanvasToolCatalogUpgrade([current], nativeCanvasToolsHash([generate('unrelated')], format), format)).toBeNull();
  });
  it.each(['canonical', 'json'] as const)('retains the saved per-shot chat when adding source-image edits (%s)', format => {
    const { projectId: _projectId, ...properties } = sceneCanvasTool.inputSchema.properties;
    const scene = { name: SCENE_CANVAS_TOOL, description: sceneCanvasTool.description, inputSchema: { ...sceneCanvasTool.inputSchema, properties } };
    const drafts = properties.drafts;
    const addedFields = new Set(['vendor', 'baseBlockingFromVideoNodeId', 'reuseBlockingFromVideoNodeId',
      'replaceBlockingResult', 'blockingCueOnly', 'shotBlockingEndpoints', 'newBlockingSpace']);
    const oldFields = Object.fromEntries(Object.entries(drafts.items.properties).filter(([key]) => !addedFields.has(key)));
    const previous = { ...scene, description:sceneDescriptionBeforeShotPreparation, inputSchema: { ...scene.inputSchema, properties: { ...properties,
      drafts: { ...drafts, items: { ...drafts.items, properties: oldFields } },
    } } };
    const newCatalog = [loader, scene];
    expect(nativeCanvasToolCatalogUpgrade(newCatalog, nativeCanvasToolsHash([loader, previous], format), format))
      .toEqual({ relayTools: [scene] });
    expect(nativeCanvasToolCatalogUpgrade(newCatalog, nativeCanvasToolsHash([loader, { ...previous, description: 'unrelated' }], format), format))
      .toBeNull();
  });
  it.each(['canonical', 'json'] as const)('relays placement and generation for a saved pre-blocking conversation (%s)', format => {
    const { projectId: _projectId, afterScene: _afterScene, offset, drafts, ...stable } = sceneCanvasTool.inputSchema.properties;
    const { description: _, ...simpleOffset } = offset;
    const oldDraftFields = Object.fromEntries(Object.entries(drafts.items.properties)
      .filter(([key]) => !['newBlockingSpace','vendor', 'blockingForVideoNodeId', 'shotBlockingCue', 'baseBlockingFromVideoNodeId',
        'reuseBlockingFromVideoNodeId', 'replaceBlockingResult', 'blockingCueOnly', 'shotBlockingEndpoints'].includes(key)));
    const oldDrafts = { ...drafts, items: { ...drafts.items, properties: oldDraftFields } };
    const { nodeIds, ...first } = stable;
    const oldScene = { name: SCENE_CANVAS_TOOL, description: sceneDescriptionBeforeShotBlocking, inputSchema: {
      ...sceneCanvasTool.inputSchema, properties: { ...first, offset: simpleOffset, nodeIds, drafts: oldDrafts },
    } };
    const { projectId: __, ...currentProps } = sceneCanvasTool.inputSchema.properties;
    const scene = { ...oldScene, description: sceneCanvasTool.description, inputSchema: { ...oldScene.inputSchema, properties: currentProps } };
    const generate = { name: 'oxlyc_generate', inputSchema: { properties: { nodeId: { type: 'string' } } } };
    const routed = { ...generate, inputSchema: { properties: { ...generate.inputSchema.properties,
      targetCanvasId: { type: 'string' }, blockingForVideoNodeId: { type: 'string' }, params: { type: 'object' } } } };
    const newTools = [loader, scene, routed];
    expect(nativeCanvasToolCatalogUpgrade(newTools, nativeCanvasToolsHash([loader, oldScene, generate], format), format))
      .toEqual({ relayTools: [scene, routed] });
    expect(nativeCanvasToolCatalogUpgrade(newTools, nativeCanvasToolsHash([loader, oldScene, { ...generate, description: 'unknown' }], format), format))
      .toBeNull();
  });
  it.each(['canonical', 'json'] as const)('upgrades a saved chat with scoped deletion tools (%s)', format => {
    const oldDelete = { name: 'oxlyc_delete_nodes', inputSchema: { properties: { nodeIds: { type: 'array' } } } };
    const newDelete = { ...oldDelete, inputSchema: { properties: { ...oldDelete.inputSchema.properties, targetCanvasId: { type: 'string' } } } };
    const batch = { name: DELETE_SUBPROJECTS_TOOL, inputSchema: { properties: { canvasIds: { type: 'array' } } } };
    expect(nativeCanvasToolCatalogUpgrade([...original, loader, newDelete, batch], nativeCanvasToolsHash([...original, loader, oldDelete], format), format))
      .toEqual({ relayTools: [newDelete, batch] });
  });
  it.each(['canonical', 'json'] as const)('gives saved chats the project canvas selector without dropping other schema checks (%s)', format => {
    const version = { type: 'string' }, targetCanvasId = { type: 'string' };
    const read = { name: 'oxlyc_read_canvas', inputSchema: { properties: { nodeId: { type: 'string' }, version } } };
    const write = { name: 'oxlyc_set_node_prompt', inputSchema: { properties: { nodeId: { type: 'string' }, prompt: { type: 'string' } } } };
    const updatedRead = { ...read, inputSchema: { properties: { ...read.inputSchema.properties, targetCanvasId } } };
    const updatedWrite = { ...write, inputSchema: { properties: { ...write.inputSchema.properties, targetCanvasId, version } } };
    const current = [loader, attachment, updatedRead, updatedWrite];
    expect(nativeCanvasToolCatalogUpgrade(current, nativeCanvasToolsHash([loader, attachment, read, write], format), format))
      .toEqual({ relayTools: [updatedRead, updatedWrite] });
    expect(nativeCanvasToolCatalogUpgrade(current, nativeCanvasToolsHash([loader, read, write], format), format))
      .toEqual({ relayTools: [updatedRead, updatedWrite, attachment] });
    expect(nativeCanvasToolCatalogUpgrade(current, nativeCanvasToolsHash([loader, { ...read, description: 'other' }, write], format), format)).toBeNull();
  });
  it.each(['canonical', 'json'] as const)('resumes a flat catalog whose organization tool predated workflow mode (%s)', format => {
    const name = ORGANIZE_CANVAS_TOOL;
    const old = { name, description: '将本轮绑定的整张画布按已有节点分类排版。一轮完成，回执包含实际移动数、锁定数和各分类数量。只需空参数。局部整理或指定节点顺序使用 oxlyc_edit_canvas。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false } };
    const latest = { name, description: organizeCanvasTool.description,
      inputSchema: { ...organizeCanvasTool.inputSchema, properties: { mode: organizeCanvasTool.inputSchema.properties.mode } } };
    const current = [...original, latest];
    const saved = nativeCanvasToolsHash([...original, old], format);
    expect(nativeCanvasToolCatalogUpgrade(current, saved, format)).toEqual({ relayTools: [latest] });
    const changed = { ...latest, inputSchema: { ...latest.inputSchema, additionalProperties: true } };
    expect(nativeCanvasToolCatalogUpgrade([...original, changed], saved, format)).toBeNull();
    expect(nativeCanvasToolCatalogUpgrade(current, nativeCanvasToolsHash([...original, { ...old, description: 'other' }], format), format)).toBeNull();
  });
  it.each(['canonical', 'json'] as const)('relays whole-canvas organization to existing flat-catalog sessions (%s)', format => {
    const previous = [...original, loader, attachment, { name: ASSET_PROMPT_REWRITE_TOOL, inputSchema: {} }];
    const organize = { name: ORGANIZE_CANVAS_TOOL, inputSchema: {} };
    const find = { name: FIND_CANVAS_NODES_TOOL, inputSchema: {} };
    expect(nativeCanvasToolCatalogUpgrade([...previous, organize], nativeCanvasToolsHash(previous, format), format)).toEqual({ relayTools: [organize] });
    expect(nativeCanvasToolCatalogUpgrade([...previous, organize, find], nativeCanvasToolsHash(previous, format), format)).toEqual({ relayTools: [organize, find] });
    const all = [...previous, organize, find];
    expect(nativeCanvasToolCatalogUpgrade(all, nativeCanvasToolsHash([...previous, find], format), format)).toEqual({ relayTools: [organize] });
    expect(nativeCanvasToolCatalogUpgrade(all, nativeCanvasToolsHash(original, format), format)).toEqual({
      relayTools: [loader, attachment, previous[previous.length - 1], organize, find],
    });
    expect(nativeCanvasToolCatalogUpgrade(all, nativeCanvasToolsHash([{ ...original[0], description: 'Unrecorded' }], format), format)).toBeNull();
  });
  it.each(['canonical', 'json'] as const)('adds asset rewriting when resuming a conversation with the earlier full catalog (%s)', format => {
    const previous = [...original, loader, attachment, { name: DRAMA_ANALYSIS_TOOL, inputSchema: {} }, { name: VIDEO_ASSET_CATALOG_TOOL, inputSchema: {} }];
    const rewrite = { name: ASSET_PROMPT_REWRITE_TOOL, inputSchema: {} };
    expect(nativeCanvasToolCatalogUpgrade([...previous, rewrite], nativeCanvasToolsHash(previous, format), format)).toEqual({ relayTools: [rewrite] });
  });
  it.each(['canonical', 'json'] as const)('exposes the new asset catalog in an existing scene-enabled conversation (%s)', format => {
    const previous = [...original, loader, attachment, { name: DRAMA_ANALYSIS_TOOL, inputSchema: {} }, { name: SCENE_CANVAS_TOOL, inputSchema: {} }];
    const directory = { name: VIDEO_ASSET_CATALOG_TOOL, inputSchema: {} };
    expect(nativeCanvasToolCatalogUpgrade([...previous, directory], nativeCanvasToolsHash(previous, format), format)).toEqual({ relayTools: [directory] });
  });
  it.each(['canonical', 'json'] as const)('makes scene placement available when reopening a saved conversation (%s)', format => {
    const previous = [...original, loader, attachment, { name: DRAMA_ANALYSIS_TOOL, inputSchema: {} }];
    const scene = { name: SCENE_CANVAS_TOOL, inputSchema: {} };
    expect(nativeCanvasToolCatalogUpgrade([...previous, scene], nativeCanvasToolsHash(previous, format), format)).toEqual({ relayTools: [scene] });
  });
  it.each(['canonical','json'] as const)('upgrades persisted video-only placement and adds the shared blocking tool (%s)',format => {
    const previous = [...original,loader,legacySceneCanvasTool];
    const scene = {...legacySceneCanvasTool,description:'scene placement with blocking images'};
    const blocking = {name:SCENE_BLOCKING_TOOL,inputSchema:{}};
    expect(nativeCanvasToolCatalogUpgrade([...original,loader,scene,blocking],nativeCanvasToolsHash(previous,format),format))
      .toEqual({relayTools:[scene,blocking]});
  });
  it.each(['canonical', 'json'] as const)('keeps existing scene-capable conversations after documenting episode subprojects (%s)', format => {
    const { projectId: _, ...properties } = sceneCanvasTool.inputSchema.properties;
    const scene = { name: SCENE_CANVAS_TOOL, description: sceneCanvasTool.description, inputSchema: { ...sceneCanvasTool.inputSchema, properties } };
    const current = [...original, loader, scene];
    const old = { ...scene, description: sceneDescriptionBeforeSubprojects };
    expect(nativeCanvasToolCatalogUpgrade(current, nativeCanvasToolsHash([...original, loader, old], format), format))
      .toEqual({ relayTools: [scene] });
    const changed = { ...old, inputSchema: { ...old.inputSchema, required: ['path'] } };
    expect(nativeCanvasToolCatalogUpgrade(current, nativeCanvasToolsHash([...original, loader, changed], format), format)).toBeNull();
  });
  it.each(['canonical', 'json'] as const)('can resume the exact catalog predating project analysis with %s hashing', format => {
    const previous = [...original, loader, attachment];
    const drama = { name: DRAMA_ANALYSIS_TOOL, inputSchema: { type: 'object' } };
    const current = [...previous, drama];
    expect(nativeCanvasToolCatalogUpgrade(current, nativeCanvasToolsHash(previous, format), format)).toEqual({ relayTools: [drama] });
    expect(nativeCanvasToolCatalogUpgrade(current, nativeCanvasToolsHash(original, format), format)).toEqual({ relayTools: [loader, attachment, drama] });
    const changed = [{ ...original[0], description: 'other' }, loader, attachment];
    expect(nativeCanvasToolCatalogUpgrade(current, nativeCanvasToolsHash(changed, format), format)).toBeNull();
  });

  it.each(['canonical', 'json'] as const)('adds attachment reads to only the exact recorded canvas catalogs with %s hashing', format => {
    const current = [...original, loader, attachment];
    for (const [previous, relayTools] of [
      [[...original, loader], [attachment]],
      [[...original, LEGACY_FIVE_CREATIVE_SKILL_TOOL], [loader, attachment]],
      [original, [loader, attachment]],
    ] as const) {
      const savedHash = nativeCanvasToolsHash([...previous], format);
      expect(nativeCanvasToolCatalogUpgrade(current, savedHash, format)).toEqual({ relayTools });
      expect(isCreativeSkillCatalogUpgrade(current, savedHash, format)).toBe(true);
    }
    expect(nativeCanvasToolCatalogUpgrade(current, nativeCanvasToolsHash(current, format), format)).toBeNull();
    for (const previous of [
      [...original, { ...loader, description: 'unrecorded loader' }],
      [...original, loader, { ...attachment, description: 'unrecorded attachment' }],
      [...original, loader, { ...attachment, inputSchema: { type: 'object', properties: { path: {} } } }],
      [{ ...original[0], annotations: { readOnlyHint: false } }, loader],
      [...original, loader, { name: 'public_tool', inputSchema: {} }],
      [...original, loader, { name: 'oxlyc_music_tool', inputSchema: {} }],
    ]) expect(nativeCanvasToolCatalogUpgrade(current, nativeCanvasToolsHash(previous, format), format)).toBeNull();
    for (const changed of [[...current, attachment], [...current, loader], [...current, original[0]],
      [...original, attachment], [...current, { name: 'unexpected', inputSchema: {} }]]) {
      expect(nativeCanvasToolCatalogUpgrade(changed, nativeCanvasToolsHash([...original, loader], format), format)).toBeNull();
    }
    expect(nativeCanvasToolCatalogUpgrade(current, 'unknown', format)).toBeNull();
  });

  it('pins the exact original five-Skill tool snapshot, including description and JSON field order', () => {
    expect(nativeCanvasToolsHash([LEGACY_FIVE_CREATIVE_SKILL_TOOL])).toBe('8ebb53798d60c266557a8f586cb59f96b4b2d76784fe5e7c78a8e3a55213621c');
    expect(nativeCanvasToolsHash([LEGACY_FIVE_CREATIVE_SKILL_TOOL], 'json')).toBe('a913da70e002f00642bbc681187c59509a70c3d0277efb17c212601b6d23be50');
  });

  it.each(['canonical', 'json'] as const)('recognizes the exact five-Skill loader upgrade and rejects unrecorded versions with %s hashing', format => {
    const current = [...original, loader], previous = [...original, LEGACY_FIVE_CREATIVE_SKILL_TOOL];
    expect(isCreativeSkillCatalogUpgrade(current, nativeCanvasToolsHash(previous, format), format)).toBe(true);
    expect(isCreativeSkillCatalogUpgrade(current, nativeCanvasToolsHash(current, format), format)).toBe(false);
    for (const unknown of [
      [...original, { ...LEGACY_FIVE_CREATIVE_SKILL_TOOL, description: 'unrecorded change' }],
      [...original, { ...LEGACY_FIVE_CREATIVE_SKILL_TOOL, annotations: { readOnlyHint: false } }],
      [...original, { ...LEGACY_FIVE_CREATIVE_SKILL_TOOL, inputSchema: { type: 'object' } }],
      [{ ...original[0], description: 'changed other tool' }, LEGACY_FIVE_CREATIVE_SKILL_TOOL],
    ]) expect(isCreativeSkillCatalogUpgrade(current, nativeCanvasToolsHash(unknown, format), format)).toBe(false);
  });

  it.each(['canonical', 'json'] as const)('permits only the single loader addition with %s hashing', format => {
    const saved = nativeCanvasToolsHash(original, format);
    expect(isCreativeSkillCatalogUpgrade([loader, ...original], saved, format)).toBe(true);
    for (const changed of [original, [loader, loader, ...original], [loader],
      [loader, ...original, { name: 'unexpected', inputSchema: {} }],
      [loader, { ...original[0], description: 'Changed' }],
      [loader, { ...original[0], inputSchema: { type: 'object', properties: { newField: {} } } }]]) {
      expect(isCreativeSkillCatalogUpgrade(changed, saved, format)).toBe(false);
    }
    expect(isCreativeSkillCatalogUpgrade([loader, ...original], 'unknown', format)).toBe(false);
  });

  it('preserves the old JSON hash while retaining canonical key/order stability for Codex and Qoder', () => {
    expect(nativeCanvasToolsHash(original, 'json')).toBe(createHash('sha256').update(JSON.stringify(original)).digest('hex'));
    const a = [{ name: 'b', inputSchema: { type: 'object', properties: { z: {}, a: {} } } }, original[0]];
    const b = [original[0], { inputSchema: { properties: { a: {}, z: {} }, type: 'object' }, name: 'b' }];
    expect(nativeCanvasToolsHash(a)).toBe(nativeCanvasToolsHash(b));
  });
});
