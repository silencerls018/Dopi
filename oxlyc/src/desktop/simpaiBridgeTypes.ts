export type SimpaiSchemaParam = {
  key: string
  label?: string
  type?: 'number' | 'choice' | 'textarea' | 'text' | 'checkbox' | string
  default?: unknown
  visible?: boolean
  interactive?: boolean
  min?: number
  max?: number
  step?: number
  choices?: unknown[]
}

export type SimpaiPreset = {
  name: string
  display_name?: string
  backend_engine?: string
  engine_type?: string
  scene?: boolean
  task_method?: string
  schema?: {
    themes?: string[]
    default_theme?: string
    theme_labels?: Record<string, string>
    theme_title?: string
    params?: SimpaiSchemaParam[]
    upload_slots?: Array<{ key: string; label?: string; visible?: boolean; interactive?: boolean }>
    per_theme?: Record<string, unknown>
  }
  media_capability?: Record<string, unknown>
  models_config?: Record<string, unknown>
  resolution_config?: Record<string, unknown>
  generation_config?: Record<string, unknown>
  model_list?: unknown[]
  has_model_probe?: boolean
  missing?: boolean
  default_prompt?: string
  default_prompt_negative?: string
  default_styles?: unknown[]
  [key: string]: unknown
}

export type SimpaiConnection = { ok: boolean; baseUrl?: string; error?: string }
export type SimpaiLaunchStatus = {
  state: 'stopped' | 'starting' | 'running' | 'stopping' | 'error'
  percent: number
  message: string
  error?: string
  baseUrl?: string
  needsInstallDir?: boolean
  installDir?: string
}

export type SimpaiInstallLocationResult = {
  ok: boolean
  installDir?: string
  error?: string
  canceled?: boolean
}

export type SimpaiLoraDetails = {
  name: string
  displayName?: string
  preview?: string
  hasPreview?: boolean
  available: boolean
}

export type SimpaiModelStatusPayload = {
  project_id: string
  preset_node: Record<string, unknown>
  user_context?: Record<string, unknown>
}

export type SimpaiBridge = {
  presence?: () => Promise<SimpaiConnection>
  loraDetails: (payload: { names: string[]; includePreview?: boolean }) => Promise<SimpaiLoraDetails[]>
  saveLora: (payload: {
    name: string
    displayName?: string
    chooseImage?: boolean
  }) => Promise<{ canceled?: boolean; item?: SimpaiLoraDetails }>
  modelDownloads: (
    payload: SimpaiModelStatusPayload & { missing_model?: Record<string, unknown> },
  ) => Promise<Record<string, unknown>>
  discover: (payload?: { force?: boolean }) => Promise<SimpaiConnection>
  installLocation: () => Promise<SimpaiInstallLocationResult>
  setInstallLocation: (payload: { installDir: string }) => Promise<SimpaiInstallLocationResult>
  pickInstallLocation: () => Promise<SimpaiInstallLocationResult>
  launch: () => Promise<SimpaiLaunchStatus>
  stop: () => Promise<SimpaiLaunchStatus>
  launchStatus: () => Promise<SimpaiLaunchStatus>
  presets: () => Promise<{
    ok: boolean
    baseUrl?: string
    presets: SimpaiPreset[]
    translations?: Record<string, string>
    error?: string
  }>
  modelCatalog: (payload: { presetNode: Record<string, unknown> }) => Promise<Record<string, unknown>>
  modelStatus: (payload: {
    project_id: string
    preset_node: Record<string, unknown>
    user_context?: Record<string, unknown>
  }) => Promise<Record<string, unknown>>
  dryRun: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>
  run: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>
  poll: (payload: { run_id: string; after_preview_serial?: number }) => Promise<Record<string, unknown>>
  control: (payload: { run_id: string; action: 'stop' }) => Promise<Record<string, unknown>>
  importOutput: (payload: { projectId: string; path: string; kind?: string }) => Promise<unknown>
}
