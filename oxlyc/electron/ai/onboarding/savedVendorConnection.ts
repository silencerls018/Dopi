import { readCatalog, normalizeProviderKind } from '../../catalog/catalogStore';
import { decryptApiKeyRecord } from '../../catalog/secrets';

/** Resolve saved credentials only in the main process, together with their saved destination. */
export function savedVendorConnection(vendorKey: string) {
  const state = readCatalog();
  const vendor = state.vendors.find(item => item.key === vendorKey);
  if (!vendor) throw new Error('供应商不存在');
  const apiKey = decryptApiKeyRecord(state.apiKeysByVendor[vendorKey]) || '';
  if (vendor.authType !== 'none' && !apiKey) throw new Error('请先保存供应商凭证');
  const meta = vendor.meta as { extraHeaders?: Record<string, string> } | undefined;
  return {
    vendorKey,
    vendorName: vendor.name,
    baseUrl: vendor.baseUrlHint || '',
    apiKey,
    authType: vendor.authType,
    authHeader: vendor.authHeader || undefined,
    authQueryParam: vendor.authQueryParam || undefined,
    providerKind: normalizeProviderKind(vendor.providerKind),
    headers: meta?.extraHeaders || {},
  };
}
