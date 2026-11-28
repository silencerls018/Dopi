import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addLibtvVideoResult, libtvVideoSource } from './libtvVideoResult';
import type { LibtvVideoJob } from '../../../../electron/catalog/libtvVideoContract';
import type { GenerationCanvasNode } from '../model/generationCanvasTypes';
const mocks = vi.hoisted(() => ({ project: 'A', canvas: 'canvas-A', nodes: [] as GenerationCanvasNode[], add: vi.fn(), update: vi.fn(), select: vi.fn() }));
vi.mock('../../project/workbenchProjectSession', () => ({ getActiveWorkbenchProjectId: () => mocks.project }));
vi.mock('../../project/projectCanvasIdentity', () => ({ getActiveProjectCanvasIdentity: () => ({ id: mocks.canvas }) }));
vi.mock('../store/generationCanvasStore', () => ({ useGenerationCanvasStore: { getState: () => ({ nodes: mocks.nodes, addNode: mocks.add, updateNode: mocks.update, selectNode: mocks.select }) } }));
describe('LibTV result ownership', () => {
  const job: LibtvVideoJob = { requestId: 'job', projectId: 'A', sourceUrl: 'https://libtv-res.liblib.art/original.mp4', action: 'hd', state: 'success', startedAt: 1, url: 'oxlyc-local://asset/A/out.mp4', providerUrl: 'https://libtv-res.liblib.art/out.mp4' };
  beforeEach(() => {
    vi.resetAllMocks(); mocks.project = 'A'; mocks.canvas = 'canvas-A';
    mocks.nodes = [{ id: 'source', title: 'original', kind: 'video', position: { x: 0, y: 0 }, categoryId: 'shots', result: { id: 'old', type: 'video', url: 'oxlyc-local://asset/A/old.mp4', providerUrl: job.sourceUrl, createdAt: 1 } }];
    mocks.add.mockImplementation(input => { const node = { ...input, id: 'new' }; mocks.nodes.push(node); return node; });
  });
  it('adds a separate result and deduplicates repeated retrieval', () => {
    expect(libtvVideoSource(mocks.nodes[0])).toBe(job.sourceUrl);
    expect(addLibtvVideoResult(job, 'source', 'canvas-A', 'Upscaled')).toBe(true);
    expect(addLibtvVideoResult(job, 'source', 'canvas-A', 'Upscaled')).toBe(true);
    expect(mocks.add).toHaveBeenCalledTimes(1); expect(mocks.update).toHaveBeenCalledWith('new', expect.objectContaining({ result: expect.objectContaining({ url: job.url }) }));
    expect(mocks.nodes[0].result?.id).toBe('old');
  });
  it('never writes a completed result into a switched project or canvas', () => {
    mocks.project = 'B'; expect(addLibtvVideoResult(job, 'source', 'canvas-A', 'out')).toBe(false);
    mocks.project = 'A'; mocks.canvas = 'canvas-B'; expect(addLibtvVideoResult(job, 'source', 'canvas-A', 'out')).toBe(false); expect(mocks.add).not.toHaveBeenCalled();
  });
  it('does not add incomplete, remote-only or deleted-source outputs', () => {
    expect(addLibtvVideoResult({ ...job, url: undefined }, 'source', 'canvas-A', 'out')).toBe(false);
    expect(addLibtvVideoResult(job, 'deleted', 'canvas-A', 'out')).toBe(false); expect(mocks.add).not.toHaveBeenCalled();
  });
});
