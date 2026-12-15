export function canvasRun(name: string, args: Record<string, unknown> = {}) {
  return { name: 'oxlyc_canvas_run', arguments: { name, arguments: args } };
}
