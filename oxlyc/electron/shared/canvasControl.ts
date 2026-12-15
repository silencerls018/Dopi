/** Public MCP names are shared with RPC validation and the live canvas. */
export const canvasControlActions = ['select', 'undo', 'redo', 'get_view', 'set_view', 'fit_view', 'list_categories', 'switch_category'] as const
export const canvasZoomRange = { min: 0.2, max: 3 } as const

// Wire values shared with the renderer registry. MCP clients use the enum to discover node types.
export const canvasNodeKinds = [
  'comfyui', 'cthink', 'text', 'character', 'scene', 'image', 'keyframe', 'video', 'audio',
  'shot', 'output', 'panorama', 'scene3d', 'whiteboard', 'model3d', 'asset',
] as const
