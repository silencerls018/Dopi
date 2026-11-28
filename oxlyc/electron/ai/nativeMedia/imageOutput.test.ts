import { expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ nativeImage: {} }));
import { validateNativeImageDimensions } from './imageOutput';
it('rejects silently ignored resolution but accepts native aspect-ratio block rounding', () => {
  expect(() => validateNativeImageDimensions(1536, 1024, { size: '1536x1024' })).not.toThrow();
  expect(() => validateNativeImageDimensions(1024, 1024, { size: '1536x1024' })).toThrow('不一致');
  expect(() => validateNativeImageDimensions(1376, 768, { AspectRatio: '16:9' })).not.toThrow();
  expect(() => validateNativeImageDimensions(1024, 1024, { AspectRatio: '16:9' })).toThrow('不一致');
});
