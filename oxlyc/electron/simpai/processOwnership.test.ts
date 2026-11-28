import { describe, expect, it } from 'vitest';
import { simpaiStopCandidates, type SimpaiProcessInfo } from './processOwnership';
import { simpaiLaunchArguments } from './launchProcess';

const root = 'E:\\SimpAI\\SimpAI_Studio_win';
const python = root + '\\python_embeded\\python.exe';
const process = (ProcessId: number, script: string, ExecutablePath = python): SimpaiProcessInfo => ({ ProcessId, ExecutablePath, CommandLine: `"${ExecutablePath}" -s "${script}"` });
const launcher = process(100, root + '\\SimpAI_Studio\\entry_without_update.py');
const comfy = process(101, root + '\\SimpAI_Studio\\comfy\\main.py');
describe('C-Think process ownership', () => {
  it('does not stop discovered services when an Oxlyc instance exits', () => {
    expect(simpaiStopCandidates([launcher, comfy], root, undefined, false)).toEqual([]);
    expect(simpaiStopCandidates([launcher, comfy], root, 200, false)).toEqual([200]);
  });
  it('manual stop targets the selected launcher, never a standalone ComfyUI using the same Python', () => {
    expect(simpaiStopCandidates([launcher, comfy], root, undefined, true)).toEqual([100]);
  });
  it('recognizes relative and quoted launcher paths', () => {
    expect(simpaiStopCandidates([process(1, 'SimpAI_Studio\\entry_without_update.py'), process(2, 'SimpAI_Studio\\entry_with_update.py')], root, undefined, true)).toEqual([1, 2]);
  });
  it('stops the tracked supervisor and discovers its real service without selecting ComfyUI', () => {
    const quote = (value: string) => `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
    const supervisor = { ProcessId: 200, ExecutablePath: python,
      CommandLine: [python, ...simpaiLaunchArguments(['SimpAI_Studio\\entry_without_update.py', '--listen', '0.0.0.0'], 'win32')].map(quote).join(' ') };
    // Do not trust arbitrary python -c commands merely containing a service path.
    // The tracked supervisor owns the tree; its normal entry-script child also
    // remains discoverable after an app restart and releases the waiting parent.
    expect(simpaiStopCandidates([supervisor, launcher, comfy], root, undefined, true)).toEqual([100]);
    expect(simpaiStopCandidates([supervisor, launcher, comfy], root, 200, true)).toEqual([200, 100]);
    expect(simpaiStopCandidates([supervisor, launcher, comfy], root, 200, false)).toEqual([200]);
  });
  it('does not stop a different installation or a script merely mentioning the directory', () => {
    const other = process(3, 'SimpAI_Studio\\entry_without_update.py', 'D:\\SimpAI\\python_embeded\\python.exe');
    const tool = { ...process(4, 'other.py'), CommandLine: `"${python}" other.py --source "${root}\\SimpAI_Studio\\entry_without_update.py"` };
    expect(simpaiStopCandidates([other, tool], root, undefined, true)).toEqual([]);
  });
});
