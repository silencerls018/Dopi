export const ORB_VIEWS = ['all', 'generated', 'assets'] as const
export type OrbView = typeof ORB_VIEWS[number]
export const ORB_LABELS: Record<OrbView, string> = { all: '全画布', generated: '成果', assets: '资产库' }
