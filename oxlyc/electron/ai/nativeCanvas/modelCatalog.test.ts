import { describe, expect, it, vi } from 'vitest';
import type { CanvasMcpClient, CanvasMcpResult, CanvasMcpTool } from './mcpClient';
import { withWorkBuddyModelCatalog } from './modelCatalog';

const name = 'oxlyc_list_models';
const models = Array.from({ length: 237 }, (_, i) => ({ vendor: i % 2 ? 'vendor-b' : 'vendor-a', vendorName: i % 2 ? '乙平台' : '甲平台',
  modelKey: `actual-family/model-${String(i).padStart(3, '0')}`, kind: i % 3 ? 'image' : 'video', label: `样本模型 ${i}` }));
const success = (value: unknown): CanvasMcpResult => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });
function fixture(result = success({ models })) {
  const tools: CanvasMcpTool[] = [
    { name, description: '公共生成模型目录', inputSchema: { type: 'object', properties: {} } },
    { name: 'oxlyc_read_canvas', description: '原始读取说明', inputSchema: { type: 'object', properties: { nodeId: { type: 'string' } } } },
  ];
  const base: CanvasMcpClient = { listTools: vi.fn(async () => tools), callTool: vi.fn(async () => result) };
  return { base, tools, client: withWorkBuddyModelCatalog(base), result };
}
const parsed = (value: CanvasMcpResult) => JSON.parse(value.content![0].text!);

describe('WorkBuddy scoped model catalog view', () => {
  it('paginates a large catalog in original order, preserves every model field and never mutates source data', async () => {
    const extended = models.map((model, i) => ({ ...model, extension: { index: i, flags: ['retained'] } }));
    const f = fixture(success({ models: extended })), before = JSON.stringify(f.result);
    const firstResult = await f.client.callTool(name, {}), first = parsed(firstResult);
    expect(first).toEqual({ models: extended.slice(0, 20), total: 237, offset: 0, nextOffset: 20 });
    expect(firstResult.content![0].text).toBe(JSON.stringify(first));
    expect(firstResult).not.toHaveProperty('structuredContent');
    const all = [...first.models];
    for (let offset = first.nextOffset; offset !== null;) {
      const next = parsed(await f.client.callTool(name, { offset, limit: 100 }));
      all.push(...next.models); offset = next.nextOffset;
    }
    expect(all).toEqual(extended);
    expect(JSON.stringify(f.result)).toBe(before);
    expect(f.base.callTool).toHaveBeenCalledWith(name, {});
    expect(parsed(await f.client.callTool(name, { offset: 500 }))).toEqual({ models: [], total: 237, offset: 500, nextOffset: null });
  });

  it('returns the same filtered page in text and structured receipts without leaking the full catalog', async () => {
    const catalog = { models: models.slice(0, 15), shotBlockingModelPreferences: { image: 'preferred' } };
    const f = fixture({ ...success(catalog), structuredContent: catalog });
    const matches = catalog.models.filter(model => model.kind === 'video');
    for (const offset of [0, 2, 4, 6]) {
      const result = await f.client.callTool(name, { kind: 'video', offset, limit: 2 });
      expect(parsed(result)).toEqual({ ...catalog, models: matches.slice(offset, offset + 2),
        total: matches.length, offset, nextOffset: offset + 2 < matches.length ? offset + 2 : null });
      expect(result.structuredContent).toEqual(parsed(result));
    }
    expect(f.result.structuredContent).toBe(catalog);
    expect(catalog.models).toEqual(models.slice(0, 15));
  });

  it('searches the whole catalog before paging and finds a precise modelKey beyond the initial page', async () => {
    const f = fixture();
    expect(parsed(await f.client.callTool(name, { query: 'ACTUAL-FAMILY/MODEL-236' })))
      .toEqual({ models: [models[236]], total: 1, offset: 0, nextOffset: null });
    const expected = models.filter(model => model.vendor === 'vendor-a' && model.kind === 'image' && model.label.includes('2'));
    expect(parsed(await f.client.callTool(name, { query: '2', kind: ' IMAGE ', vendor: 'VENDOR-A', offset: 2, limit: 7 })))
      .toEqual({ models: expected.slice(2, 9), total: expected.length, offset: 2, nextOffset: 9 });
    for (const query of ['vendor-b', 'video', '样本模型 236']) {
      const page = parsed(await f.client.callTool(name, { query, limit: 100 }));
      const matches = models.filter(model => [model.vendor, model.kind, model.modelKey, model.label].some(value => value.includes(query)));
      expect(page.models).toEqual(matches.slice(0, 100));
      expect(page.total).toBe(matches.length);
    }
  });

  it('exposes pagination only in the wrapped tool catalog and leaves original schemas untouched', async () => {
    const f = fixture(), before = JSON.stringify(f.tools), wrapped = await f.client.listTools();
    expect(JSON.stringify(f.tools)).toBe(before);
    expect(wrapped[1]).toBe(f.tools[1]);
    expect(wrapped[0]).not.toBe(f.tools[0]);
    expect(wrapped[0].description).toContain('nextOffset');
    expect(wrapped[0].inputSchema).toMatchObject({ additionalProperties: false, properties: {
      query: { type: 'string', maxLength: 512 }, offset: { type: 'integer', minimum: 0 }, limit: { default: 20, minimum: 1, maximum: 100 },
    } });
    expect(Object.keys(wrapped[0].inputSchema.properties as object)).toEqual(['query', 'kind', 'vendor', 'offset', 'limit']);
  });

  it('fully passes through errors, unknown result formats and additional content blocks', async () => {
    const cases: CanvasMcpResult[] = [
      { isError: true, content: [{ type: 'text', text: '详细错误'.repeat(20_000) }] },
      { isError: true, ...success({ models }) }, {}, { content: [{ type: 'text', text: 'not JSON' }] },
      success({ error: '原始错误', models: [] }), success({ models: 'unknown' }), success({ models: [{ modelKey: 'incomplete' }] }),
      success([models]), { content: [{ type: 'image', data: 'image-data', mimeType: 'image/png' }] },
      { content: [{ type: 'text', text: JSON.stringify({ models }) }, { type: 'text', text: 'additional warning' }] },
    ];
    for (const result of cases) expect(await fixture(result).client.callTool(name, {})).toBe(result);
  });

  it('preserves transport errors, metadata and all other tool arguments/results without rewriting', async () => {
    const metadata = { ...success({ models }), _meta: { trace: 'keep' } }, f = fixture(metadata);
    expect(await f.client.callTool(name, {})).toHaveProperty('_meta', metadata._meta);
    const args = { projectId: 'authorized-project', nodeId: 'node-1', nested: { retain: true } };
    expect(await f.client.callTool('oxlyc_read_canvas', args)).toBe(metadata);
    expect(f.base.callTool).toHaveBeenLastCalledWith('oxlyc_read_canvas', args);
    const failure = new Error('expired canvas turn');
    vi.mocked(f.base.callTool).mockRejectedValueOnce(failure);
    await expect(f.client.callTool(name, { query: 'anything' })).rejects.toBe(failure);
  });

  it.each([
    ['unexpected project', { projectId: 'other-project' }], ['unexpected canvas', { canvasId: 'other-canvas' }],
    ['unknown field', { extra: true }], ['array args', []], ['string args', 'query'],
    ['query number', { query: 42 }], ['query null', { query: null }], ['query array', { query: ['image'] }],
    ['query too long', { query: 'x'.repeat(513) }], ['kind blank', { kind: ' ' }], ['vendor non-string', { vendor: false }],
    ['vendor too long', { vendor: 'x'.repeat(129) }], ['limit zero', { limit: 0 }], ['limit negative', { limit: -1 }],
    ['limit too high', { limit: 101 }], ['limit fractional', { limit: 1.5 }], ['limit string', { limit: '20' }],
    ['limit null', { limit: null }], ['limit NaN', { limit: NaN }], ['limit infinite', { limit: Infinity }],
    ['offset negative', { offset: -1 }], ['offset fractional', { offset: 0.5 }], ['offset unsafe', { offset: Number.MAX_SAFE_INTEGER + 1 }],
  ])('rejects invalid %s before calling the scoped client', async (_description, args) => {
    const f = fixture();
    await expect(f.client.callTool(name, args)).rejects.toThrow('模型目录');
    expect(f.base.callTool).not.toHaveBeenCalled();
  });

  it('accepts omitted/null parameters, empty queries and exact pagination boundaries', async () => {
    const f = fixture();
    for (const args of [undefined, null, { query: '' }, { query: '  ' }]) expect(parsed(await f.client.callTool(name, args)).models).toHaveLength(20);
    expect(parsed(await f.client.callTool(name, { limit: 100 })).models).toHaveLength(100);
    expect(parsed(await f.client.callTool(name, { offset: 237, limit: 1 })).nextOffset).toBeNull();
    expect(parsed(await f.client.callTool(name, { offset: Number.MAX_SAFE_INTEGER })).models).toEqual([]);
    expect(parsed(await f.client.callTool(name, { query: 'x'.repeat(512) })).total).toBe(0);
    expect(parsed(await fixture(success({ models: [] })).client.callTool(name, {}))).toEqual({ models: [], total: 0, offset: 0, nextOffset: null });
  });
});
