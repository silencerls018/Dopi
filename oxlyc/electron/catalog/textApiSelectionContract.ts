export type TextApiRef = { vendorKey: string; modelKey: string };
export type TextApiDefault = TextApiRef & { reasoningEffort?: string };
export type TextApiReasoning = {
  selected: string; options: string[];
  state: 'available' | 'unknown' | 'unsupported' | 'model';
  actualModel?: string;
  managedByAccount?: boolean;
  accountReasoningEffort?: string;
};
export type TextApiChoice = TextApiRef & {
  label: string;
  available: boolean;
  configured?: boolean;
  reason?: 'disabled' | 'missing-key' | 'missing-url' | 'invalid-protocol' | 'compatibility-disabled';
};
/** Public metadata only: never send credentials through this endpoint. */
export type TextApiSelection = {
  choices: TextApiChoice[];
  selected: TextApiRef | null;
  effective: TextApiRef | null;
  reasoning?: TextApiReasoning;
  botSync?: { profiles: number; sessions: number; pending: number; errors: string[] };
};
