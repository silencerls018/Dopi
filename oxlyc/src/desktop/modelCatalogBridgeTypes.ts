/** Model catalog metadata and configuration IPC. Credentials are written, never read. */
export type ModelCatalogBridge = {
    getShotBlockingModelPreferences?: () => Promise<import('../../electron/shared/shotBlockingModelChoice').ShotModelPreferences>
    setShotBlockingModelPreference?: (phase:import('../../electron/shared/shotBlockingModelChoice').ShotModelPhase, choice:import('../../electron/shared/shotBlockingModelChoice').ShotModelIdentity|null) => Promise<import('../../electron/shared/shotBlockingModelChoice').ShotModelPreferences>
    setModelsEnabledAsync?: (changes: import('../../electron/catalog/modelEnabledChanges').ModelEnabledChange[]) => Promise<import('../../electron/catalog/modelEnabledChanges').ModelEnabledChange[]>
    refreshRunningHubModels?: () => Promise<import('../../electron/catalog/runninghubSchema').RunningHubSyncResult>
    settingsSnapshot?: () => Promise<{ vendors: unknown[]; models: unknown[]; mappings: unknown[] }>
    listVendorsAsync?: () => Promise<unknown[]>
    listModelsAsync?: (params?: unknown) => Promise<unknown[]>
    healthAsync?: () => Promise<unknown>
    upsertVendorApiKeyAsync?: (vendorKey: string, payload: unknown) => Promise<unknown>
    clearVendorApiKeyAsync?: (vendorKey: string) => Promise<unknown>
    listVendors: () => unknown[]
    listModels: (params?: unknown) => unknown[]
    listMappings: (params?: unknown) => unknown[]
    listMappingsAsync?: (params?: unknown) => Promise<unknown[]>
    health: () => unknown
    upsertVendor: (payload: unknown) => unknown
    deleteVendor: (key: string) => void
    upsertVendorApiKey: (vendorKey: string, payload: unknown) => Promise<unknown>
    clearVendorApiKey: (vendorKey: string) => unknown
    upsertModel: (payload: unknown) => unknown
    /** 自定义调用（2026-08-04）：契约（编辑器变量表/模板）。旧 preload 可能没有 → 可选。 */
    customCallContract?: () => {
      variables: Array<{ name: string; type: string }>
      templates: Array<{ id: string; script: string }>
    }
    /** AI 帮写指令（主进程契约单源拼好，渲染层喂给文本脑）。 */
    customCallAiInstruction?: (payload: {
      vendorKey: string
      modelKey: string
      material: string
      currentScript?: string
      lastError?: string
    }) => string
    /** 试跑：真调一次最小请求，返回产物 + 请求/响应 transcript（Authorization 已脱敏）。 */
    customCallTestRun?: (payload: { vendorKey: string; modelKey: string; script: string }) => Promise<{
      ok: boolean
      assets: string[]
      errorMessage?: string
      transcript: Array<{
        method: string
        url: string
        status: 'ok' | 'error'
        durationMs: number
        requestPreview?: string
        responsePreview?: string
        errorMessage?: string
      }>
      durationMs: number
    }>
    deleteModel: (vendorKey: string, modelKey: string) => void
    deleteModels: (targets: { vendorKey: string; modelKey: string }[]) => void
    upsertMapping: (payload: unknown) => unknown
    deleteMapping: (id: string) => void
    exportPackage: (params?: unknown) => unknown
    importPackage: (payload: unknown) => Promise<unknown>
    testMapping: (id: string, payload: unknown) => Promise<unknown>
    fetchDocs: (payload: unknown) => Promise<unknown>
    probeComfyui: (
      baseUrl?: string,
    ) => Promise<{ ok: true; summary: string; version?: string } | { ok: false; error: string }>
    /** 校验 + 识别 workflow_api.json 可绑定节点（同步）。analysis 结构见 comfyuiWorkflowImport.WorkflowAnalysis。 */
    analyzeComfyWorkflow: (text: string) => { ok: true; analysis: unknown } | { ok: false; error: string }
    /** 缺件对账（异步问本机 /object_info）：缺节点类 + 引用了本机没有的模型文件 + combo 可选值。旧 preload 可能没有 → 可选。 */
    reconcileComfyWorkflow?: (
      text: string,
      vendorKey?: string,
    ) => Promise<
      | {
          ok: true
          serverReachable: boolean
          unknownNodeTypes: string[]
          missingEnumValues: Array<{
            nodeId: string
            classType: string
            title?: string
            inputKey: string
            value: string
          }>
          enumOptions?: Array<{ classType: string; inputKey: string; options: string[] }>
        }
      | { ok: false; error: string }
    >
    /** T1：贴什么格式都吃——界面格式借 ComfyUI 自己的前端转成 API 再分析。旧 preload 可能没有 → 可选。 */
    analyzeComfyWorkflowSmart?: (
      text: string,
      vendorKey?: string,
    ) => Promise<{ ok: true; analysis: unknown; convertedText?: string } | { ok: false; error: string }>
    /** T2：读用户自己 ComfyUI 里的官方模板库（几百个）。null = 没连上/这台没有模板包。 */
    listComfyuiTemplates?: (vendorKey?: string) => Promise<Array<{
      name: string
      title: string
      description: string
      group: string
      groupType: string
      tags: string[]
      tutorialUrl: string
      thumbnailUrl: string
    }> | null>
    /** T2：取一个模板并备好导入所需（已转 API 格式 + 缺件对账 + combo 选项）。 */
    getComfyuiTemplateDetail?: (
      name: string,
      vendorKey?: string,
    ) => Promise<
      | {
          apiText: string
          unknownNodeTypes: string[]
          missingEnumValues: Array<{
            nodeId: string
            classType: string
            title?: string
            inputKey: string
            value: string
          }>
          enumOptions: Array<{ classType: string; inputKey: string; options: string[] }>
          serverReachable: boolean
        }
      | { error: string }
    >
    /** ComfyUI 预置模板清单（S5）：静态数据，启用前走 reconcile 缺件闸。旧 preload 可能没有 → 可选。 */
    listComfyuiPresets?: () => Array<{
      key: string
      labelZh: string
      descZh: string
      workflowText: string
      binding: unknown
      models: Array<{ file: string; dir: string; url: string }>
    }>
    /** 按绑定落库为用户自有 model+mapping（同步）。enumOptions 可选 = combo 参数烤成真实文件下拉。 */
    importComfyWorkflow: (payload: {
      text: string
      binding: unknown
      labelZh: string
      enumOptions?: unknown
      vendorKey?: string
    }) => { ok: true; modelKey: string; kind: string; taskKind: string } | { ok: false; error: string }
    /** 用同一 modelKey 更新已导入 workflow（同步）。 */
    updateComfyWorkflow?: (payload: {
      modelKey: string
      text: string
      binding: unknown
      labelZh: string
      enumOptions?: unknown
      vendorKey?: string
    }) => { ok: true; modelKey: string; kind: string; taskKind: string } | { ok: false; error: string }
}
