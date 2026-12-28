import { describe, expect, it } from 'vitest';
import { applyNativeImageSchema, parseNativeImageSchema } from './parameterDiscovery';
import { nativeParameterInstruction, nativeParameterMismatch, nativeParameterValues } from './parameters';
import type { NativeMediaModel } from './contract';
const model: NativeMediaModel = { id: 'default', name: 'native', modes: ['text_to_image', 'image_edit'] };
describe('installed native parameter contracts', () => {
  it('preserves the canvas aspect_ratio when the native tool names it AspectRatio', () => {
    const schema = parseNativeImageSchema('antigravity', Buffer.from("Optional aspect ratio for the generated image. Supported values: '1:1', '3:4'. Default is '1:1'."));
    const controls = applyNativeImageSchema('antigravity', model, schema, 'fixture').parameters!.text_to_image!;
    expect(nativeParameterValues(controls, { aspect_ratio: '3:4' })).toEqual({ AspectRatio: '3:4' });
    expect(() => nativeParameterValues(controls, { aspect_ratio: '3:4', native_AspectRatio: '1:1' })).toThrow('比例参数冲突');
  });
  it.each(['1:2', '9:21'])('passes %s to an existing native image ratio field only', ratio => {
    const schema = parseNativeImageSchema('antigravity', Buffer.from("Optional aspect ratio for the generated image. Supported values: '1:1', '16:9'. Default is '1:1'."));
    const controls = applyNativeImageSchema('antigravity', model, schema, 'fixture').parameters!.image_edit!;
    expect(nativeParameterValues(controls, { native_AspectRatio: ratio }, 'image')).toEqual({ AspectRatio: ratio });
    expect(() => nativeParameterValues(controls, { native_AspectRatio: ratio }, 'video')).toThrow('原生工具支持');
    expect(() => nativeParameterValues(controls, { native_AspectRatio: '6:11' }, 'image')).toThrow('原生工具支持');
    const unrelated = { ...controls[0], key: 'native_background', nativeKey: 'background' };
    expect(() => nativeParameterValues([unrelated], { native_background: ratio }, 'image')).toThrow('原生工具支持');
  });
  it('reads Qoder native size enums, including newly added sizes, without borrowing API quality', () => {
    const schema = parseNativeImageSchema('qoder', 'ImageGen:{parametersJsonSchema:{properties:{size:{enum:["1024x1024","1536x1024","2048x2048"]}}}},VideoGen:{enum:["720P"]}');
    const controls = applyNativeImageSchema('qoder', model, schema, 'fixture').parameters!.text_to_image!;
    expect(controls).toHaveLength(1); expect(controls[0].options.map(option => option.value)).toContain('2048x2048');
    expect(nativeParameterValues(controls, { native_size: '1536x1024' })).toEqual({ size: '1536x1024' });
    expect(() => nativeParameterValues(controls, { native_size: '1280x720' })).toThrow('原生工具支持');
    expect(() => nativeParameterValues(controls, { native_quality: 'high' })).toThrow('不支持参数');
  });
  it('fails closed when an updated runtime no longer exposes a recognized schema', () => {
    expect(parseNativeImageSchema('qoder', 'size: ["1024x1024"]')).toEqual({});
    expect(applyNativeImageSchema('codex', model, {}, '').parameters!.text_to_image).toEqual([]);
  });
  it('does not invent official CodeBuddy parameter controls from private desktop source', () => {
    const schema = parseNativeImageSchema('workbuddy', 'The text description of the image Quality: low, medium, high');
    expect(schema).toEqual({});
    const result = applyNativeImageSchema('workbuddy', model, schema, '');
    expect(result.parameters!.text_to_image).toEqual([]);
    expect(result.parameterNotice).toContain('公开接口');
    expect(() => nativeParameterValues([], { native_quality: 'high' })).toThrow('不支持参数');
    expect(nativeParameterInstruction({})).toBe('');
  });
  it('discovers Antigravity ratios and Codex transparency from their own tool definitions', () => {
    const ratios = parseNativeImageSchema('antigravity', Buffer.from("Optional aspect ratio for the generated image. Supported values: '1:1', '16:9'. Default is '1:1'."));
    const agy = applyNativeImageSchema('antigravity', model, ratios, 'fixture');
    expect(nativeParameterValues(agy.parameters!.text_to_image!, { native_AspectRatio: '16:9' })).toEqual({ AspectRatio: '16:9' });
    const codex = applyNativeImageSchema('codex', model, parseNativeImageSchema('codex', 'struct ImagegenArgs prompt transparent_background referenced_image_paths'), 'fixture');
    expect(nativeParameterValues(codex.parameters!.image_edit!, { native_transparent_background: false })).toEqual({ transparent_background: false });
    expect(nativeParameterValues(codex.parameters!.text_to_image!)).toEqual({});
  });
  it('checks the actual native call, including deferred JSON inputs, and rejects prompt-only claims', () => {
    expect(nativeParameterMismatch({ size: '1536x1024', revise: false }, { toolName: 'ImageGen', arguments: '{"size":"1536x1024","revise":false}' })).toBe('');
    expect(nativeParameterMismatch({ size: '1536x1024', revise: false }, { toolName: 'ImageGen', params: { size: '1536x1024', revise: false } })).toBe('');
    expect(nativeParameterMismatch({ size: '1536x1024' }, { prompt: 'Use size 1536x1024', size: '1024x1024' })).toContain('size');
    expect(nativeParameterMismatch({ revise: false }, { revise: 'false' })).toContain('revise');
  });
});
