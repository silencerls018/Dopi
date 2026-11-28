import { expect, it } from 'vitest';
import { contentSecurityPolicyForUrl } from './contentSecurityPolicy';

it('permits native transcript streaming only inside the Hermes embed', () => {
  const embedded = contentSecurityPolicyForUrl('oxlyc-local://hermes/index.html')!;
  expect(embedded.split('; ').find(value => value.startsWith('media-src'))).toContain('hermes-media:');
  expect(embedded.split('; ').find(value => value.startsWith('connect-src'))).toContain('hermes-media:');
  expect(contentSecurityPolicyForUrl('file:///main/index.html')).not.toContain('hermes-media:');
  expect(contentSecurityPolicyForUrl('https://example.com')).toBeNull();
});

it('permits both official Skills Hub hosts only inside the Hermes embed', () => {
  const frames = (url: string) => contentSecurityPolicyForUrl(url)?.split('; ').find(value => value.startsWith('frame-src'));
  expect(frames('oxlyc-local://hermes/index.html')).toBe('frame-src oxlyc-local://hermes https://hermes-agent.nousresearch.com https://nousresearch.github.io');
  expect(frames('file:///main/index.html')).toBe('frame-src oxlyc-local://hermes');
});
