import { expect, it } from 'vitest';
import { nativeMediaArchetype } from './nativeMedia';
import { vendorIsUsable, resolveUsableModelForNode } from '../../workbench/generationCanvas/runner/usableVendorModel';
import { applyNativeImageSchema } from '../../../electron/ai/nativeMedia/parameterDiscovery';
import { taskTemplateParams } from '../../../electron/catalog/taskParams';
import { parseControlInput } from '../../workbench/generationCanvas/nodes/controls/parameterControlModel';
import { nativeParameterValues } from '../../../electron/ai/nativeMedia/parameters';
import { buildModelControls } from '../../workbench/generationCanvas/nodes/controls/parameterControlModel';
it('preserves every native option, native defaults and editable size presets instead of API preferences', () => {
  const controls = buildModelControls({ parameterControls: [
    { key: 'native_AspectRatio', label: '画幅', type: 'select', options: [{ value: '1:1', label: '1:1' }, { value: '4:5', label: '4:5' }, { value: '16:9', label: '16:9' }], defaultValue: '1:1' },
    { key: 'native_quality', label: '画质', type: 'select', options: [{ value: '', label: '原生默认' }, { value: 'medium', label: '中' }], defaultValue: '' },
    { key: 'native_size', label: '分辨率', type: 'text', options: [{ value: '1024x1024', label: '1024x1024' }], defaultValue: '1024x1024' },
  ] }, true, false);
  expect(controls.find(c => c.key === 'native_AspectRatio')).toMatchObject({ defaultValue: '1:1', options: [{ value: '1:1' }, { value: '4:5' }, { value: '16:9' }] });
  expect(controls.find(c => c.key === 'native_quality')?.defaultValue).toBe('');
  expect(controls.find(c => c.key === 'native_size')).toMatchObject({ type: 'text' });
});
it('carries the selected control through canvas value parsing and production task params into native arguments', () => {
  const model = applyNativeImageSchema('codex', { id: 'default', name: 'Codex', modes: ['text_to_image', 'image_edit'] }, { transparent: true }, 'fixture');
  const archetype = nativeMediaArchetype('codex-local', 'codex-imagegen', { nativeMedia: model })!;
  expect(archetype.id).toBe('codex-imagegen'); expect(archetype.modes.map(mode => mode.id)).toEqual(['t2i', 'i2i']);
  const control = archetype.modes[0].params[0];
  const params = taskTemplateParams({ extras: { [control.key]: parseControlInput(control, 'false'), size: '16:9' } });
  expect(nativeParameterValues(model.parameters!.text_to_image!, params)).toEqual({ transparent_background: false });
});
it('builds future native models from advertised modes without hardcoded model names', () => {
  const archetype = nativeMediaArchetype('workbuddy-native-video', 'future-video-v9', { nativeMedia: { modes: ['image_to_video'] } });
  expect(archetype?.modes[0].slots[0]).toMatchObject({ inputKey: 'reference_images', min: 1, max: 1 });
  expect(archetype?.modes[0].transportTaskKind).toBe('image_to_video');
});
it('hides unavailable native providers and never substitutes a paid API for a disabled account', () => {
  expect(vendorIsUsable({ key: 'workbuddy-native-image', name: 'WorkBuddy', enabled: true, authType: 'none', meta: { nativeMedia: { available: false } }, createdAt: '', updatedAt: '' })).toBe(false);
  expect(resolveUsableModelForNode({ vendor: 'workbuddy-native-image', modelKey: 'same-model', usable: new Set(['api']), models: [{ vendorKey: 'api', modelKey: 'same-model', kind: 'image', labelZh: 'API', enabled: true, createdAt: '', updatedAt: '' }] })).toBeNull();
});
