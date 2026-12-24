import { describe, expect, it, vi } from 'vitest';
import { canvasDirectoryTools, withCanvasDirectory } from './canvasDirectory';
import { videoAssetCatalogTool } from '../../shared/videoAssetCatalogTool';
import { nativeCanvasToolsHash } from './toolCatalogCompatibility';
import { organizeCanvasTool } from '../../shared/organizeCanvasTool';
import { botDramaAnalysisCatalog, dramaAnalysisTool } from '../../shared/dramaAnalysisTool';

const node = { name: 'oxlyc_edit_canvas', inputSchema: { type: 'object', required: ['nodes'] } };
const media = { name: 'oxlyc_generate', inputSchema: { type: 'object', required: ['intent'] } };

describe('scoped canvas directory', () => {
  it('retains the v1 declarations pinned in existing native sessions', () => {
    expect(nativeCanvasToolsHash(canvasDirectoryTools)).toBe('8c4f5c1aab350d6e4be4b535a29c42c08e551e320e126601eab6c1f434b34400');
    expect(nativeCanvasToolsHash(canvasDirectoryTools, 'json')).toBe('2255256bcf3281ce9db70ddc4b0002e2162228692271bbe30efbcfee051653f3');
  });
  it('explains canvas defaults on topic and exact lookups without changing registered tools or project BOT defaults', async () => {
    const registered = { name: dramaAnalysisTool.name, inputSchema: dramaAnalysisTool.inputSchema, description: dramaAnalysisTool.description };
    const hash = nativeCanvasToolsHash([registered]);
    const host = withCanvasDirectory({ listTools: async () => [registered], callTool: vi.fn() });
    for (const args of [{ topic: 'drama' }, { topic: 'assets' }, { tool: registered.name }]) {
      const page = await host.callTool('oxlyc_canvas_directory', args);
      const [entry] = JSON.parse(page.content![0].text!).tools;
      expect(entry.description).toContain('自动入库');
      const { mode, ...fields } = entry.inputSchema.properties;
      expect(mode.description).toContain('默认 analysis');
      expect(mode.enum).toEqual(registered.inputSchema.properties.mode.enum);
      expect({ ...fields, mode: registered.inputSchema.properties.mode }).toEqual(registered.inputSchema.properties);
    }
    expect(nativeCanvasToolsHash([registered])).toBe(hash);
    expect(botDramaAnalysisCatalog.inputSchema.properties.mode.description).toContain('默认 full');
    expect(botDramaAnalysisCatalog.inputSchema.properties.action.enum).not.toContain('publish');
  });
  it('advertises only the compact entry points and discovers a topic when requested', async () => {
    const source = { listTools: vi.fn(async () => [node, media]), callTool: vi.fn() };
    const directory = withCanvasDirectory(source);
    expect((await directory.listTools()).map(tool => tool.name)).toEqual(['oxlyc_canvas_directory', 'oxlyc_canvas_run']);
    expect(source.listTools).not.toHaveBeenCalled();
    const result = await directory.callTool('oxlyc_canvas_directory', { topic: 'layout' });
    const page = JSON.parse(result.content[0].text!);
    expect(page.tools).toEqual([node]);
    expect(page.guidance).toContain('layout');
    expect(source.callTool).not.toHaveBeenCalled();
    const receipt = { content: [{ type: 'image', mimeType: 'image/png', data: 'aGVsbG8=' }] };
    source.callTool.mockResolvedValue(receipt);
    const args = { nodes: ['one'] };
    expect(await directory.callTool('oxlyc_canvas_run', { name: node.name, arguments: args })).toBe(receipt);
    expect(source.callTool).toHaveBeenCalledWith(node.name, args);
    expect(source.listTools).toHaveBeenCalledTimes(1);
  });

  it('routes whole-canvas layout without a canvas overview in a directory-based session', async () => {
    const source = { listTools: async () => [organizeCanvasTool], callTool: vi.fn().mockResolvedValue({ content: [] }) };
    const directory = withCanvasDirectory(source);
    const entry = await directory.callTool('oxlyc_canvas_directory', { topic: 'layout' });
    expect(JSON.parse(entry.content![0].text!).guidance).toContain(organizeCanvasTool.name);
    expect(JSON.parse(entry.content![0].text!).tools).toHaveLength(1);
    await directory.callTool('oxlyc_canvas_run', { name: organizeCanvasTool.name, arguments: {} });
    expect(source.callTool).toHaveBeenCalledExactlyOnceWith(organizeCanvasTool.name, {});
  });
  it('returns distinct contracts for editing an existing prompt, creating drafts and reviewing asset-library prompts', async () => {
    const names = ['oxlyc_find_canvas_nodes', 'oxlyc_read_canvas', 'oxlyc_set_node_prompt', 'oxlyc_add_nodes',
      'oxlyc_connect_nodes', 'oxlyc_create_image_node', 'oxlyc_create_video_node', 'oxlyc_asset_prompt_rewrite',
      'oxlyc_generate', 'oxlyc_drama_analysis', 'oxlyc_load_canvas_skill'];
    const callTool = vi.fn();
    const host = withCanvasDirectory({ listTools: async () => names.map(name => ({ name, inputSchema: {} })), callTool });
    const read = async (topic: string) => JSON.parse((await host.callTool('oxlyc_canvas_directory', { topic })).content![0].text!);
    const prompts = await read('prompts');
    expect(prompts.tools.map((entry: { name: string }) => entry.name)).toEqual(names.slice(0, 3));
    expect(prompts.guidance).toContain('version');
    expect((await read('nodes')).tools.map((entry: { name: string }) => entry.name).sort()).toEqual(
      [names[0], ...names.slice(3, 7)].sort());
    expect((await read('assetWriting')).tools.map((entry: { name: string }) => entry.name)).toEqual([names[7]]);
    for (const topic of ['assets', 'drama']) {
      expect((await read(topic)).tools.map((entry: { name: string }) => entry.name)).toContain('oxlyc_drama_analysis');
    }
    expect((await read('creative')).guidance).toContain('storyboard-keyframes');
    expect(callTool).not.toHaveBeenCalled();
  });

  it('keeps large topic pages compact and preserves every field in the exact tool lookup', async () => {
    const bulky = { ...media, description: '生成素材。' + '模板规则'.repeat(2200) };
    const host = withCanvasDirectory({ listTools: async () => [bulky, { ...node, name: 'oxlyc_list_models' }], callTool: vi.fn() });
    const page = JSON.parse((await host.callTool('oxlyc_canvas_directory', { topic: 'media' })).content![0].text!);
    expect(page.tools.map((entry: { name: string }) => entry.name)).toContain(bulky.name);
    expect(page.schemaLookup).toContain('tool');
    expect(JSON.stringify(page)).not.toContain('模板规则');
    const exact = await host.callTool('oxlyc_canvas_directory', { tool: bulky.name });
    expect(JSON.parse(exact.content![0].text!).tools).toEqual([bulky]);
  });

  it('bounds implicit video catalog reads, honors requested pages and never substitutes canvas creation for a card', async () => {
    const callTool = vi.fn(async () => ({ content: [{ type: 'text', text: '{"assets":[],"nextOffset":12}' }] }));
    const host = withCanvasDirectory({ listTools: async () => [videoAssetCatalogTool,
      { name: 'oxlyc_add_nodes', inputSchema: {} }, { name: 'oxlyc_create_asset_groups', inputSchema: {} }], callTool });
    const lookup = await host.callTool('oxlyc_canvas_directory', { topic: 'library' });
    const page = JSON.parse(lookup.content![0].text!);
    expect(page.tools).toEqual([]);
    expect(page.guidance).toContain('禁止用建节点');
    const name = videoAssetCatalogTool.name;
    const receipt = await host.callTool('oxlyc_canvas_run', { name, arguments: {} });
    expect(callTool).toHaveBeenLastCalledWith(name, { limit: 12 });
    expect(JSON.parse(receipt.content![0].text!).nextOffset).toBe(12);
    const args = { offset: 12, scene: '2-1', limit: 75 };
    await host.callTool('oxlyc_canvas_run', { name, arguments: args });
    expect(callTool).toHaveBeenLastCalledWith(name, args);
  });

  it('keeps the first overview compact without dropping later rows, exact prompts or error evidence', async () => {
    const nodes = Array.from({ length: 176 }, (_, index) => ({ id: String(index), prompt: 'x'.repeat(58) }));
    const edges = nodes.slice(0, 100), groups = nodes.slice(0, 40);
    const callTool = vi.fn(async (_: string, args: Record<string, unknown>) => {
      const page = args.nodeId ? { nodeId: args.nodeId, prompt: 'x'.repeat(12000), version: 'version-1' } : {
        nodes: nodes.slice(Number(args.offset ?? 0)), edges: edges.slice(Number(args.edgeOffset ?? 0)),
        groups: groups.slice(Number(args.groupOffset ?? 0)), totalNodes: nodes.length, totalEdges: edges.length,
        totalGroups: groups.length, nextOffset: null, nextEdgeOffset: null, nextGroupOffset: null,
      };
      return { content: [{ type: 'text', text: JSON.stringify(page) }] };
    });
    const name = 'oxlyc_read_canvas';
    const host = withCanvasDirectory({ listTools: async () => [{ name, inputSchema: {} }], callTool });
    const read = async (args: Record<string, unknown>) => JSON.parse(
      (await host.callTool('oxlyc_canvas_run', { name, arguments: args })).content![0].text!);
    const first = await read({});
    expect(first.nodes).toHaveLength(24);
    expect(first.totalNodes).toBe(nodes.length);
    const rest = await read({ offset: first.nextOffset, edgeOffset: first.nextEdgeOffset, groupOffset: first.nextGroupOffset });
    expect([...first.nodes, ...rest.nodes]).toEqual(nodes);
    expect([...first.edges, ...rest.edges]).toEqual(edges);
    expect([...first.groups, ...rest.groups]).toEqual(groups);
    expect((await read({ offset: 0 })).nodes).toEqual(nodes);
    expect((await read({ nodeId: '1' })).prompt).toHaveLength(12000);
  });

  it('counts the topic guidance in the discovery page budget', async () => {
    const generation = { ...media, description: '生成素材。' + '字'.repeat(5000) };
    const tools = [generation, { ...node, name: 'oxlyc_list_models' }];
    expect(JSON.stringify(tools).length).toBeLessThan(6000);
    const host = withCanvasDirectory({ listTools: async () => tools, callTool: vi.fn() });
    const page = JSON.parse((await host.callTool('oxlyc_canvas_directory', { topic: 'media' })).content![0].text!);
    expect(page.schemaLookup).toContain('tool');
    expect(page.guidance).toContain('delivery_pending');
  });

  it('lists newly available operations without exposing tools outside this turn', async () => {
    const future = { name: 'new_operation', inputSchema: {} };
    const source = { listTools: vi.fn(async () => [future]), callTool: vi.fn() };
    const directory = withCanvasDirectory(source);
    const index = await directory.callTool('oxlyc_canvas_directory', {});
    expect(JSON.parse(index.content[0].text!).tools).toEqual([future.name]);
    const exact = await directory.callTool('oxlyc_canvas_directory', { tool: future.name });
    expect(JSON.parse(exact.content[0].text!).tools).toEqual([future]);
    for (const name of ['oxlyc_delete_project', 'oxlyc_canvas_run', '__proto__']) {
      expect((await directory.callTool('oxlyc_canvas_run', { name, arguments: {} })).isError).toBe(true);
    }
    expect((await directory.callTool('oxlyc_canvas_directory', { topic: 'constructor' })).isError).toBe(true);
    expect(source.callTool).not.toHaveBeenCalled();
  });

  it('delivers the Markdown prompt file conventions with the creative guide', async () => {
    const directory = withCanvasDirectory({ listTools: async () => [], callTool: vi.fn() });
    const topic = await directory.callTool('oxlyc_canvas_directory', { topic: 'creative' });
    expect(JSON.parse(topic.content![0].text!).guidance).toContain('写入前和完整读回后都核对数量');
    expect(JSON.stringify(await directory.listTools())).not.toContain('写入前和完整读回后都核对数量');
  });

  it('decodes exactly one layer without interpreting nested strings or changing the operation allowlist', async () => {
    const source = { listTools: async () => [node], callTool: vi.fn(async () => ({ content: [] })) };
    const directory = withCanvasDirectory(source);
    const run = (name: string, args: unknown) => directory.callTool('oxlyc_canvas_run', { name, arguments: args });
    const original = { payload: { draft: '{"user text":true}' }, escaped: '中文\n"}' };
    expect((await run(node.name, original)).isError).not.toBe(true);
    expect((await run(node.name, JSON.stringify(original))).isError).not.toBe(true);
    expect(source.callTool.mock.calls).toEqual([[node.name, original], [node.name, original]]);
    for (const invalid of [null, [], '[]', 'null', '42', '', JSON.stringify(JSON.stringify(original)), JSON.stringify(original).slice(0, -1)]) {
      const response = await run(node.name, invalid);
      expect(response.isError).toBe(true);
      expect(response.content![0].text).toContain('本次未执行');
    }
    expect((await run('oxlyc_not_available', '{}')).isError).toBe(true);
    expect(source.callTool).toHaveBeenCalledTimes(2);
  });

  it('allows a transient lookup failure to be retried and returns underlying errors unchanged', async () => {
    const receipt = { isError: true, content: [{ type: 'text', text: '项目已切换' }] };
    const source = { listTools: vi.fn(async () => [node]).mockRejectedValueOnce(new Error('暂时离线')), callTool: vi.fn(async () => receipt) };
    const directory = withCanvasDirectory(source);
    const run = () => directory.callTool('oxlyc_canvas_run', { name: node.name, arguments: {} });
    await expect(run()).rejects.toThrow('暂时离线');
    expect(await run()).toBe(receipt);
    expect(source.callTool).toHaveBeenCalledTimes(1);
  });
});
