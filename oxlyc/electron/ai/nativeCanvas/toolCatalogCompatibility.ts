import { createHash } from 'node:crypto';
import type { CanvasMcpTool } from './mcpClient';
import { LEGACY_FIVE_CREATIVE_SKILL_TOOL } from './legacyFiveCreativeSkillTool';
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../shared/canvasAttachments';
import { DRAMA_ANALYSIS_TOOL } from '../../shared/dramaAnalysisTool';
import { SCENE_CANVAS_TOOL } from '../../shared/sceneCanvasTool';
import { VIDEO_ASSET_CATALOG_TOOL } from '../../shared/videoAssetCatalogTool';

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

/** Only the recorded canvas additions are compatible. A Codex thread cannot replace
 * persisted dynamicTools, so return exactly the new/replaced tools for its scoped relay.
 * Every other tool, including descriptions/annotations, must match the saved hash. */
export function nativeCanvasToolCatalogUpgrade(tools: CanvasMcpTool[], savedHash: string, format: HashFormat = 'canonical'):
  { relayTools: CanvasMcpTool[] } | null {
  if (new Set(tools.map(tool => tool.name)).size !== tools.length || nativeCanvasToolsHash(tools, format) === savedHash) return null;
  const loader = tools.find(tool => tool.name === CREATIVE_SKILL_LOADER_TOOL);
  if (!loader) return null;
  for (const name of [VIDEO_ASSET_CATALOG_TOOL, SCENE_CANVAS_TOOL, DRAMA_ANALYSIS_TOOL]) {
    const addition = tools.find(tool => tool.name === name);
    if (!addition) continue;
    const before = tools.filter(tool => tool !== addition);
    if (nativeCanvasToolsHash(before, format) === savedHash) return { relayTools: [addition] };
    const earlier = nativeCanvasToolCatalogUpgrade(before, savedHash, format);
    if (earlier) return { relayTools: [...earlier.relayTools, addition] };
  }
  const attachment = tools.find(tool => tool.name === CANVAS_CHAT_ATTACHMENT_TOOL);
  const withoutAttachment = tools.filter(tool => tool.name !== CANVAS_CHAT_ATTACHMENT_TOOL);
  if (attachment && nativeCanvasToolsHash(withoutAttachment, format) === savedHash) return { relayTools: [attachment] };
  const previous = withoutAttachment.filter(tool => tool.name !== CREATIVE_SKILL_LOADER_TOOL);
  if (nativeCanvasToolsHash(previous, format) === savedHash
    || nativeCanvasToolsHash([...previous, LEGACY_FIVE_CREATIVE_SKILL_TOOL], format) === savedHash) {
    return { relayTools: [loader, ...(attachment ? [attachment] : [])] };
  }
  return null;
}

/** Qoder and Doubao refresh their complete scoped catalog when resuming. */
export function isCreativeSkillCatalogUpgrade(tools: CanvasMcpTool[], savedHash: string, format: HashFormat = 'canonical'): boolean {
  return nativeCanvasToolCatalogUpgrade(tools, savedHash, format) !== null;
}
