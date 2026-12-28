import type { ProviderKind } from './providerKind';

export type RoleApiType = ProviderKind | 'codex-login';

export type RoleApiSettings = {
  roleId: string;
  apiMode: 'general' | 'catalog' | 'custom';
  catalogVendorKey?: string;
  catalogModelKey?: string;
  customApiBaseUrl: string;
  customApiKey: string;
  customApiKeyUnavailable?: boolean;
  customApiModel: string;
  customApiType: RoleApiType;
};

export type RoleSettingsSnapshot = RoleApiSettings & {
  wikiReadEnabled: boolean;
  soul: string;
  skills: Array<{ name: string; content: string; references?: Record<string, string> }>;
};

export type RoleConnectionState = {
  id: string;
  name: string;
  apiMode: RoleApiSettings['apiMode'];
  hasCustomApi: boolean;
  settingsUnavailable?: boolean;
};

export type RoleMaintenanceState = RoleConnectionState & {
  defaultsAvailable: boolean;
  wikiReadEnabled: boolean;
  wikiHasContent: boolean;
};
