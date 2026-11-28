import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CREATIVE_SKILL_LOADER_TOOL, isCreativeSkillCatalogUpgrade, nativeCanvasToolCatalogUpgrade, nativeCanvasToolsHash } from './toolCatalogCompatibility';
import { LEGACY_FIVE_CREATIVE_SKILL_TOOL } from './legacyFiveCreativeSkillTool';
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../shared/canvasAttachments';
import { DRAMA_ANALYSIS_TOOL } from '../../shared/dramaAnalysisTool';
import { SCENE_CANVAS_TOOL } from '../../shared/sceneCanvasTool';
import { VIDEO_ASSET_CATALOG_TOOL } from '../../shared/videoAssetCatalogTool';

const original = [{ name: 'oxlyc_read_canvas', description: 'Read', inputSchema: { type: 'object' } }];
const loader = { name: CREATIVE_SKILL_LOADER_TOOL, inputSchema: { type: 'object' } };
const attachment = { name: CANVAS_CHAT_ATTACHMENT_TOOL, description: 'Read attached data only',
  inputSchema: { type: 'object', properties: { attachmentId: { type: 'string' } }, required: ['attachmentId'], additionalProperties: false },
  annotations: { readOnlyHint: true } };

describe('creative Skill catalog migration', () => {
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
