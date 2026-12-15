/* global window */
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { evaluateWithWatchdog, runtimeParameters } from './upstream/protocol.mjs';

// Serialized into the signed-in desktop renderer. Use a new native uploader
// for this file only. No access to the active conversation, composer or draft.
async function uploadInDesktop({ base64, mimeType, name, kind }, appId) {
  const chunks = window['chunk_@flow-web/desktop'] || window['@flow-web/desktop:stable'];
  if (!chunks?.push) return null;
  const req = await new Promise(resolve => chunks.push([['dopi_media_' + crypto.randomUUID()], {}, resolve]));
  const matches = Object.entries(req.m || {}).filter(([, factory]) => {
    const source = factory.toString();
    return source.includes('UploaderService') && source.includes('addImageFile(') && source.includes('uploader_service_upload');
  });
  if (matches.length !== 1) return null;
  const { UploaderService } = req(matches[0][0]);
  const userId = localStorage.getItem('flow_tea_user_id');
  if (!userId || userId === '0' || typeof UploaderService !== 'function') return null;
  const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(base64) : Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const file = new File([bytes], name, { type: mimeType });
  // Doubao's BOT_CHAT uploader uses the same media service for video and audio.
  const image = kind === 'image';
  const uploader = new UploaderService({ type: image ? 2 : 4, scene: '5', userId, appId });
  const controller = new AbortController();
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      const fail = () => reject(new Error('Media upload failed'));
      timer = setTimeout(() => { controller.abort(); fail(); }, image ? 60000 : 180000);
      const task = uploader.upload(file, {
        complete: ({ uploadResult } = {}) => {
          if (!image) {
            const vid = uploadResult?.Vid;
            if (!vid) return fail();
            resolve({ vid, size: file.size, duration: uploadResult.VideoMeta?.Duration });
            return;
          }
          const uri = uploadResult?.ImageUri || uploadResult?.Uri;
          if (!uri) return fail();
          resolve({ uri, width: uploadResult.ImageWidth || 0, height: uploadResult.ImageHeight || 0 });
        },
        error: fail,
      }, { signal: controller.signal });
      Promise.resolve(task).then(key => { if (key === null) fail(); }, fail);
    });
  } finally {
    clearTimeout(timer);
  }
}

const formats = {
  image: { 'image/png': 'png', 'image/webp': 'webp', 'image/jpeg': 'jpg' },
  video: { 'video/mp4': 'mp4', 'video/quicktime': 'mov' },
  audio: { 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/mp4': 'm4a', 'audio/aac': 'aac' },
};

export function attachmentKey(file) {
  if ((file?.type === 1 || file?.type == null) && file?.image?.uri) return 'image:' + file.image.uri;
  if (file?.type === 2 && file.media?.vid && [1, 2].includes(file.media.media_type))
    return (file.media.media_type === 1 ? 'audio:' : 'video:') + file.media.vid;
}

function validBytes(base64, kind) {
  const limit = (kind === 'video' ? 64 : 20) * 1024 * 1024;
  return typeof base64 === 'string' && base64.length > 0 && base64.length <= Math.ceil(limit / 3) * 4
    && !/[^A-Za-z0-9+/=]/.test(base64) && Buffer.byteLength(base64, 'base64') <= limit;
}

// One file at a time. Do not forward paths, names, input URLs or desktop drafts.
async function uploadOne(client, { file, kind, index }, appId, signal, check) {
  const { mimeType } = file;
  const base64 = file.readBase64 ? await file.readBase64() : file.base64;
  if (!validBytes(base64, kind)) throw new Error('豆包参考素材无效或过大，未提交生成。');
  await check();
  signal.throwIfAborted();
  const format = formats[kind][mimeType];
  const name = 'reference-' + (index + 1) + '.' + format;
  const args = JSON.stringify([{ base64, mimeType, name, kind }, appId]);
  const result = await evaluateWithWatchdog(client, '(' + uploadInDesktop.toString() + ')(...' + args + ')',
    kind === 'image' ? 65000 : 185000).catch(() => null);
  signal.throwIfAborted();
  await check();
  const base = { identifier: randomUUID(), parse_state: 0, review_state: 0, upload_status: 1, progress: 100, src: '' };
  if (kind === 'image') {
    if (typeof result?.uri !== 'string' || !result.uri || result.uri.length > 1024 || /[\s?#:]/.test(result.uri))
      throw new Error('第 ' + (index + 1) + ' 张参考图上传失败，未提交生成。请确认豆包桌面端已连接且能上传图片。');
    const { uri, width, height } = result;
    return { ...base, type: 1, image: { name, uri, image_ori: { url: '', width, height, format, url_formats: {} } } };
  }
  if (typeof result?.vid !== 'string' || !/^[a-zA-Z0-9_-]{1,256}$/.test(result.vid) || !(result.size > 0))
    throw new Error('第 ' + (index + 1) + ' 个参考' + (kind === 'video' ? '视频' : '音频') + '上传失败，未提交生成。');
  if (result.duration > 0 && Math.abs(result.duration - file.durationSeconds) > 0.5)
    throw new Error('豆包返回的参考素材时长与原文件不一致，未提交生成。');
  return { ...base, type: 2, media: {
    name, vid: result.vid, media_type: kind === 'video' ? 2 : 1, size: result.size,
    duration: result.duration > 0 ? result.duration : file.durationSeconds,
  } };
}

export async function uploadReferenceMedia(client, input, signal, check) {
  const files = [];
  for (const [kind, list] of [['image', input.referenceImages], ['video', input.referenceVideos], ['audio', input.referenceAudios]]) {
    if (!list?.length) continue;
    const max = kind === 'image' ? (input.kind === 'video' ? 30 : 6) : 10;
    if (list.length > max) throw new Error('豆包参考素材数量超出上限。');
    for (const [index, file] of list.entries()) {
      if (!Object.hasOwn(formats[kind], file?.mimeType) ||
          (typeof file.readBase64 !== 'function' && !validBytes(file.base64, kind)))
        throw new Error('豆包参考素材格式或大小不符合要求，未提交生成。');
      files.push({ file, kind, index });
    }
  }
  if (!files.length) return [];
  const { params } = await runtimeParameters(client);
  const attachments = [];
  for (const item of files) {
    signal.throwIfAborted();
    attachments.push(await uploadOne(client, item, params.aid, signal, check));
  }
  return [{ block_type: 10052, block_id: randomUUID(), parent_id: '', meta_info: [], extra_info: {}, append_fields: [],
    content: { attachment_block: { attachments }, pc_event_block: '' } }];
}
