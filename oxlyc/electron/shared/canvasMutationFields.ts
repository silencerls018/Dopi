/** Shared by external catalogs and the native assistant's per-turn directory. */
export const canvasMutationFields = {
  dryRun: {
    type: 'boolean',
    description: '设为 true 仅预演，查看影响和 revision，不写画布。提交时省略或设为 false，并传 ifRevision。',
    default: false,
  },
  ifRevision: {
    type: 'string',
    pattern: '^[0-9a-f]{64}$',
    description: '只在画布仍与预演或 context 返回的 revision 一致时执行。冲突后重新读取并核对范围。',
  },
} as const
