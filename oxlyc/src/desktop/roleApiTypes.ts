import type { ProviderKind } from './providerKind';

export type RoleApiType = ProviderKind | 'codex-login';

export type RoleSettingsSnapshot = {
  roleId: string;
  wikiReadEnabled: boolean;
  soul: string;
  skills: Array<{ name: string; content: string; references?: Record<string, string> }>;
  apiMode: 'general' | 'catalog' | 'custom';
  catalogVendorKey?: string;
  catalogModelKey?: string;
  customApiBaseUrl: string;
  customApiKey: string;
  customApiModel: string;
  customApiType: RoleApiType;
};
