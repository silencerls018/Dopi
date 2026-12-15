export type PromptSyncSetupAction =
  | { kind: 'status' | 'install' | 'logout'; remote: string }
  | { kind: 'login'; remote: string; username: string; token: string }

export type PromptSyncSetupStatus = { gitInstalled: boolean; username: string | null; readOnly?: boolean; qrExpired?: boolean; downloadOpened?: boolean }
export type PromptSyncSetupResult = { ok: true; status: PromptSyncSetupStatus } | { ok: false; error: string }

export type PromptQrAction = { kind: 'start' | 'poll' | 'cancel'; remote: string; id: string }
export type PromptQrResult = { ok: true; state: 'waiting' | 'complete' | 'cancelled'; url?: string; retryInMs?: number } | { ok: false; error: string }
