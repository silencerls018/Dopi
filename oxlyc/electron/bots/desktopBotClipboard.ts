import { clipboard, nativeImage } from 'electron';

const TEXT_LIMIT = 16 * 1024 * 1024;
const IMAGE_LIMIT = 20 * 1024 * 1024;

/** Explicit BOT copy/paste gestures use the desktop clipboard. The cross-origin
 * renderer has no ambient clipboard permission; keep that boundary intact. */
export async function handleDesktopBotClipboard(payload: Record<string, unknown>): Promise<true | string | null> {
  if (payload.action === 'write-text') {
    if (typeof payload.text !== 'string') throw new Error('复制内容必须是文本');
    if (Buffer.byteLength(payload.text, 'utf8') > TEXT_LIMIT) throw new Error('复制内容过大，请分段复制');
    await clipboard.writeText(payload.text);
    return true;
  }
  if (payload.action === 'read-image') {
    const items = await clipboard.read();
    for (const type of ['image/png', 'image/jpeg'] as const) {
      const item = items.find(entry => entry.types.includes(type));
      if (!item) continue;
      const blob = await item.getType(type);
      if (blob.size > IMAGE_LIMIT) throw new Error('剪贴板图片过大，请改为选择文件');
      const image = nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()));
      if (image.isEmpty()) continue;
      const png = image.toPNG();
      if (png.length > IMAGE_LIMIT) throw new Error('剪贴板图片过大，请改为选择文件');
      return `data:image/png;base64,${png.toString('base64')}`;
    }
    return null;
  }
  throw new Error('Unsupported BOT clipboard action');
}
