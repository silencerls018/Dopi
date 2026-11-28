import { describe, expect, it } from 'vitest';
import { repairManifest, repairPointer } from './crewRepairPatch';

describe('bounded repair scopes', () => {
  it('maps concrete fields but refuses prose and root edits', () => {
    expect(repairPointer('parent.result.cuts[0].duration')).toBe('/result/cuts/0/duration');
    expect(repairPointer('finalTask.metadata.resolutions')).toBe('/metadata/resolutions');
    expect(repairPointer('brief.coverage_plan[0]')).toBeNull();
    expect(repairPointer('finalTask.result.variants.15s[0].prompt.ACTIVE_REFERENCES.@甲')).toBeNull();
  });
  it('pins a source version, accepts a leaf and rejects whole-object repair', () => {
    const task = { id: 't_source', result: '{"cuts":[{"duration":4,"prompt":"keep"}]}' };
    const issue = { code: 'handoff_cut_duration', path: 'parent.result.cuts[0].duration', message: 'wrong' };
    expect(repairManifest(task, [issue]).paths).toEqual(['/result/cuts/0/duration']);
    expect(() => repairManifest(task, [{...issue, path: 'parent.result.cuts[0]'}])).toThrow('范围过宽');
    expect(() => repairManifest(task, [{...issue, path: 'parent.result.missing.duration'}])).toThrow('不存在');
    expect(() => repairManifest(task, [{...issue, path: 'finalTask.metadata.worker_session_id'}])).toThrow('可信');
  });
});
