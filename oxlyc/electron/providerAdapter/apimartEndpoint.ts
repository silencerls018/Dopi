/** Explicit documented service endpoints. Always retain the user's configured origin. */
export function isApimartEndpoint(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl);
    return ['https:', 'http:'].includes(url.protocol) &&
      ['api.apimart.ai', 'api.apib.ai'].includes(url.hostname) &&
      ['', '/', '/v1', '/v1/'].includes(url.pathname);
  } catch { return false; }
}

export function apimartModelsMetadataUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '')}/v1/models?expand=parameters`;
}
