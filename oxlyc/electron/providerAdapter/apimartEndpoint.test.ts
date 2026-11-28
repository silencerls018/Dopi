import { describe, expect, it } from 'vitest';
import { isApimartEndpoint, apimartModelsMetadataUrl } from './apimartEndpoint';

describe('APIMart and APIB endpoints', () => {
  it.each(['api.apimart.ai', 'api.apib.ai'])('preserves %s and normalizes one v1 prefix', host => {
    for (const suffix of ['', '/', '/v1', '/v1/']) {
      const base = `https://${host}${suffix}`;
      expect(isApimartEndpoint(base)).toBe(true);
      expect(apimartModelsMetadataUrl(base)).toBe(`https://${host}/v1/models?expand=parameters`);
    }
  });
  it.each(['https://api.apib.ai.example.com/v1', 'https://example.com/v1', 'https://api.apib.ai/custom', 'invalid'])('does not infer compatibility for %s', base => {
    expect(isApimartEndpoint(base)).toBe(false);
  });
});
