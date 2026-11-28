// Runs in the native ComfyUI renderer. Reuse its painted canvas, including custom
// node previews, instead of maintaining another graph renderer on the Oxlyc canvas.
export function captureWorkflowPreview(app: { graph?: { _nodes?: Array<{ pos: number[]; size: number[] }> }; canvas?: { canvas?: HTMLCanvasElement; bgcanvas?: HTMLCanvasElement; ds?: { scale: number; offset: number[] }; draw?: (a: boolean, b: boolean) => void } }): string | null {
  try {
    const source = app.canvas?.canvas;
    if (!source?.width || !source.height) return null;
    app.canvas?.draw?.(true, true);
    let x = 0, y = 0, width = source.width, height = source.height;
    const ds = app.canvas?.ds, ratio = source.width / (source.getBoundingClientRect().width || source.width);
    if (ds && app.graph?._nodes?.length) {
      const boxes = app.graph._nodes.flatMap(node => {
        if (![...node.pos || [], ...node.size || []].every(Number.isFinite) || !node.pos || !node.size) return [];
        const left = (node.pos[0] + ds.offset[0]) * ds.scale * ratio, top = (node.pos[1] + ds.offset[1] - 30) * ds.scale * ratio;
        const right = left + node.size[0] * ds.scale * ratio, bottom = top + (node.size[1] + 30) * ds.scale * ratio;
        return right > 0 && bottom > 0 && left < width && top < height ? [[left, top, right, bottom]] : [];
      });
      if (boxes.length) {
        x = Math.max(0, Math.min(...boxes.map(b => b[0])) - 24); y = Math.max(0, Math.min(...boxes.map(b => b[1])) - 24);
        width = Math.min(source.width, Math.max(...boxes.map(b => b[2])) + 24) - x;
        height = Math.min(source.height, Math.max(...boxes.map(b => b[3])) + 24) - y;
      }
    }
    const preview = document.createElement('canvas'), scale = Math.min(1, 640 / width, 400 / height);
    preview.width = Math.max(1, Math.round(width * scale)); preview.height = Math.max(1, Math.round(height * scale));
    const ctx = preview.getContext('2d'); if (!ctx) return null;
    ctx.fillStyle = '#17191d'; ctx.fillRect(0, 0, preview.width, preview.height);
    const background = app.canvas?.bgcanvas;
    if (background?.width && background.height) ctx.drawImage(background, x, y, width, height, 0, 0, preview.width, preview.height);
    ctx.drawImage(source, x, y, width, height, 0, 0, preview.width, preview.height);
    return preview.toDataURL('image/jpeg', 0.76);
  } catch { return null; } // A cross-origin plugin image must never prevent saving the workflow.
}
