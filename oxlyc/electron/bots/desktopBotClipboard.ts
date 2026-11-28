import { clipboard } from 'electron';

const TEXT_LIMIT = 16 * 1024 * 1024;
const IMAGE_LIMIT = 20 * 1024 * 1024;

/** Explicit BOT copy/paste gestures use the desktop clipboard. The cross-origin
 * renderer has no ambient clipboard permission; keep that boundary intact. */
export function handleDesktopBotClipboard(payload: Record<string, unknown>): true | string | null {
  if (payload.action === 'write-text') {
    if (typeof payload.text !== 'string') throw new Error('复制内容必须是文本');
    if (Buffer.byteLength(payload.text, 'utf8') > TEXT_LIMIT) throw new Error('复制内容过大，请分段复制');
    clipboard.writeText(payload.text);
    return true;
  }
  if (payload.action === 'read-image') {
    const image = clipboard.readImage();
    if (image.isEmpty()) return null;
    const png = image.toPNG();
    if (png.length > IMAGE_LIMIT) throw new Error('剪贴板图片过大，请改为选择文件');
    return `data:image/png;base64,${png.toString('base64')}`;
  }
  throw new Error('Unsupported BOT clipboard action');
}
