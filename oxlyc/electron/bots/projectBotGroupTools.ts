import fs from 'node:fs';
import path from 'node:path';
import { isSeq, type Document } from 'yaml';
import { oxlycMcpServerName } from '../capabilityCore/hermesMcpRegistration';

const crew = new Set(['oxlyc', 'film-director', 'gaffer', 'cinematographer', 'production-designer', 'screenwriter', 'storyboard-artist']);
const bundle = 'hermes-api-server';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// provisionBlenderBot and ensureBuiltinBotProfiles install different seed
// receipts. These three profiles have no global project-scope plugin or MCP.
function bundledTemplate(source: string, profile: string, tools: unknown[]): boolean {
  const blender = profile === 'blender-u5927-u5e08';
  if (!blender && profile !== 'oxlyc-bot-jubao' && profile !== 'oxlyc-bot-jingzai') return false;
  const initial = ['terminal', 'file', 'skills', 'memory'];
  if (blender) initial.push('oxlyc');
  const provisioned = [...initial, 'kanban', 'wiki'];
  if (!blender) provisioned.push('oxlyc');
  if (!same(tools, initial) && !same(tools, provisioned)) return false;
  try {
    const file = blender ? 'blender-skills-source.json' : '.oxlyc-bot.json';
    const receipt = JSON.parse(fs.readFileSync(path.join(source, file), 'utf8'));
    if (receipt?.profile !== profile) return false;
    return blender
      ? receipt.version === 1 && Array.isArray(receipt.skills) && receipt.skills.includes('blender-core')
      : receipt.id === profile.slice('oxlyc-'.length);
  } catch { return false; }
}

/** Check the source before project-specific MCP rekeying. Only the exact lists
 * produced by DOPI's managed role setup are candidates for this migration. */
export function managedGroupTemplate(source: string, doc: Document): boolean {
  const profile = path.basename(source);
  const list = doc.getIn(['platform_toolsets', 'api_server']);
  if (!isSeq(list)) return false;
  if (!crew.has(profile)) return !doc.hasIn(['mcp_servers', 'oxlyc']) && bundledTemplate(source, profile, list.toJSON());
  const server = oxlycMcpServerName(profile);
  const plugins = doc.getIn(['plugins', 'enabled']);
  if (!isSeq(plugins) || !plugins.toJSON().includes('oxlyc-project-scope')
      || doc.getIn(['mcp_servers', server, 'enabled']) !== true
      || !/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(String(doc.getIn(['mcp_servers', server, 'url'])))) return false;
  const role = [profile === 'storyboard-artist' ? 'vision' : 'kanban', 'skills', 'wiki', server];
  return same(list.toJSON(), [...role, 'memory']) || (profile === 'oxlyc' && same(list.toJSON(), ['memory', ...role]));
}

type Config = {
  platform_toolsets?: { api_server?: unknown };
  known_builtin_toolsets?: { api_server?: unknown };
  known_plugin_toolsets?: { api_server?: unknown };
  mcp_servers?: Record<string, { url?: string; protocol?: string }>;
};

function pickedByUser(config?: Config): boolean {
  return config?.known_builtin_toolsets?.api_server !== undefined || config?.known_plugin_toolsets?.api_server !== undefined;
}

/** Hermes resolves RoomLink turns from api_server. Add its own composite to
 * the imported default, retaining the existing role tools and MCP selection.
 * The native resolver still applies agent.disabled_toolsets last. */
export function inheritGroupTools(next: Config, previous: unknown, local?: Config): void {
  if (!next.platform_toolsets || pickedByUser(next)) return;
  const tools = next.platform_toolsets.api_server;
  const baseline = previous as Config | undefined;
  const prior = baseline?.platform_toolsets?.api_server;
  if (!Array.isArray(tools)) return;
  // A dangling "oxlyc" in a bundled template had no corresponding server.
  // Leave MCP discovery implicit: naming the first project server would
  // exclude other enabled servers, including user-installed integrations.
  const bundled = tools[0] === 'terminal';
  if (bundled && local?.mcp_servers?.oxlyc !== undefined) return;
  const upgraded = [bundle, ...tools.filter(tool => !bundled || tool !== 'oxlyc')];
  // A picker save can equal the last baseline. Never reverse an upgrade or
  // apply a new one just because its user-visible values match a template.
  if ((pickedByUser(baseline) || pickedByUser(local)) && !same(prior, upgraded)) return;
  next.platform_toolsets.api_server = upgraded;

  // Normal three-way merging handles a new project or an exact match. The
  // old installer also appended recall and the project drama server AFTER
  // writing the baseline. Only recognize that precise, ordered suffix once.
  if (!local?.platform_toolsets) return;
  const saved = local.platform_toolsets.api_server;
  if (!Array.isArray(saved) || !same(prior, tools) || !same(saved.slice(0, tools.length), tools)) return;
  const suffix = saved.slice(tools.length);
  if (bundled) {
    if (same(suffix, ['session_search'])) local.platform_toolsets.api_server = [...upgraded, 'session_search'];
    return;
  }
  if (suffix[0] === 'session_search') suffix.shift();
  const [name] = suffix;
  if (suffix.length !== 1 || typeof name !== 'string' || !/^drama_[a-f0-9]{14}$/.test(name)) return;
  const server = local.mcp_servers?.[name];
  if (server?.protocol !== 'legacy' || !/^http:\/\/127\.0\.0\.1:\d+\/mcp\/project-drama$/.test(server.url || '')) return;
  local.platform_toolsets.api_server = [bundle, ...saved];
}
