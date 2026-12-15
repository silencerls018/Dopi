import fs from 'node:fs/promises';
import { nativeImage } from 'electron';
import { absolutePathFromLocalAssetUrl } from '../../assets/localAssetFile';
import { sniffMediaContentType } from '../../assets/sniffMediaContentType';
import { toUrlList } from '../../catalog/dreaminaInputFiles';
import { hasImageEditReferences } from '../../catalog/taskParams';
import { hardenedFetch } from '../../hardenedFetch';
import type { DoubaoReferenceImage } from '../doubaoAgent/media';
import type { NativeMediaKind, NativeMediaModel } from './contract';
import { verifiedFileReader } from './doubaoReferenceFiles';

export type DoubaoReferenceUrls = { images: string[]; videos: string[]; audios: string[] };

// The ordered slot is authoritative. A duplicated first frame/image or source
// video is fine, but stale extras must not silently add files the user removed.
function orderedUrls(primary: unknown, aliases: unknown[], firstFrames: unknown[] = []): string[] {
  // Never drop an unresolved item from the middle of a mixed submission.
  for (const field of [primary, ...aliases, ...firstFrames]) {
    if (field == null || field === '') continue;
    const values = Array.isArray(field) ? field : [field];
    if (values.some(item => typeof item !== 'string' || !item.trim()))
      throw new Error('豆包参考素材未就绪，请检查输入文件。');
  }
  const ordered = toUrlList(primary);
  const rest = toUrlList(aliases);
  // taskTemplateParams may also copy the first frame to image_url. Check the
  // frame against the authoritative order before reporting generic alias drift.
  const frames = toUrlList(firstFrames);
  const urls = ordered.length ? ordered : [...new Set([...rest, ...frames])];
  if (frames.some(url => url !== urls[0])) throw new Error('豆包首帧与第一张参考图不一致，请检查图片顺序。');
  if (ordered.length && rest.some(url => !ordered.includes(url)))
    throw new Error('豆包参考素材与当前选择不一致，请检查节点中的素材。');
  return urls;
}

function videoUrls(params: Record<string, unknown>): DoubaoReferenceUrls {
  if (toUrlList([params.last_frame_url, params.lastFrameUrl, params.end_frame_url]).length)
    throw new Error('豆包当前不支持指定尾帧，请使用参考图片。');
  const images = orderedUrls(params.reference_images, [params.referenceImages, params.reference_image_urls,
    params.referenceImageUrls, params.image_urls, params.styleReferenceImages, params.characterReferenceImages,
    params.compositionReferenceImages, params.image_url, params.imageUrl, params.image, params.referenceImageUrl],
    [params.first_frame_url, params.firstFrameUrl]);
  const videos = orderedUrls(params.reference_video_urls, [params.referenceVideoUrls, params.source_video_url,
    params.sourceVideoUrl, params.video_urls, params.referenceVideos]);
  const audios = orderedUrls(params.reference_audio_urls, [params.referenceAudioUrls, params.source_audio_url,
    params.sourceAudioUrl, params.audio_urls, params.referenceAudios]);
  return { images, videos, audios };
}

export function validateDoubaoReferenceCounts(urls: DoubaoReferenceUrls, limits: NativeMediaModel) {
  const check = (count: number, max: number | undefined, kind: string, unit: string) => {
    if (count && !max) throw new Error(`当前豆包模型不支持${kind}，请移除该素材或选择其他模型。`);
    if (max && count > max) throw new Error(`当前豆包模型最多支持 ${max} ${unit}${kind}。`);
  };
  check(urls.images.length, limits.maxReferences, '参考图', '张');
  check(urls.videos.length, limits.maxVideoReferences, '参考视频', '段');
  check(urls.audios.length, limits.maxAudioReferences, '参考音频', '段');
  if (limits.maxMediaReferences) check(urls.videos.length + urls.audios.length, limits.maxMediaReferences, '音视频素材', '段');
  if (urls.audios.length && !urls.images.length && !urls.videos.length && !/^seedance-2\.5(?:-flash)?$/.test(limits.id))
    throw new Error('此豆包模型使用参考音频时还需添加图片或视频。');
}

/** The archetype owns reference order. Standard aliases often repeat its first image or a subset. */
export function doubaoReferenceUrls(kind: NativeMediaKind, taskKind?: string, params: Record<string, unknown> = {}): DoubaoReferenceUrls {
  if (kind === 'video') {
    const inputs = videoUrls(params);
    const count = inputs.images.length + inputs.videos.length + inputs.audios.length;
    if (taskKind === 'image_to_video') {
      if (!count) throw new Error('豆包图生视频缺少可读取的素材，请检查输入。');
    } else if (taskKind !== 'text_to_video' || count || hasImageEditReferences({ extras: params })) {
      throw new Error('豆包文生视频不接受参考素材，请切换到「图生视频」。');
    }
    return inputs;
  }
  const urls = toUrlList(params.reference_images);
  const append = (values: unknown[]) => {
    for (const url of toUrlList(values)) if (!urls.includes(url)) urls.push(url);
  };
  append([params.referenceImages, params.reference_image_urls, params.referenceImageUrls, params.image_urls,
    params.styleReferenceImages, params.characterReferenceImages, params.compositionReferenceImages]);
  const other = toUrlList([params.reference_video_urls, params.reference_audio_urls, params.source_video_url,
    params.referenceVideoUrls, params.referenceAudioUrls, params.sourceVideoUrl, params.last_frame_url, params.lastFrameUrl,
    params.video_urls, params.audio_urls, params.referenceVideos, params.referenceAudios]);
  const firstFrame = toUrlList([params.first_frame_url, params.firstFrameUrl]);
  if (other.length || firstFrame.some(url => !urls.includes(url)))
    throw new Error('豆包当前不支持首尾帧、视频或音频参考素材。图生图请使用图片参考槽。');

  append([params.image_url, params.imageUrl, params.image, params.referenceImageUrl]);
  if (taskKind === 'image_edit') {
    if (!urls.length) throw new Error('豆包图生图缺少可读取的参考图。');
    return { images: urls, videos: [], audios: [] };
  }
  if (urls.length || hasImageEditReferences({ extras: params }) || taskKind !== 'text_to_image')
    throw new Error('请使用豆包图生图模式发送图片参考素材。');
  return { images: [], videos: [], audios: [] };
}

const maxBytes = 20 * 1024 * 1024;
const tooLarge = '豆包单张参考图不能超过 20 MB，请缩小图片后再试。';

function validImage(bytes: Buffer, type: string): boolean {
  if (bytes.length < 32) return false;
  // Electron nativeImage handles PNG/JPEG but cannot decode WebP. Check its RIFF container instead.
  if (type === 'image/webp') return bytes.readUInt32LE(4) + 8 <= bytes.length
    && ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('ascii', 12, 16));
  if (type !== 'image/png' && type !== 'image/jpeg') return false;
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) return false;
  const { width, height } = image.getSize();
  return width > 0 && height > 0;
}

async function referenceBytes(url: string, projectId: string): Promise<Buffer> {
  if (/^data:image\/(?:png|jpe?g|webp);base64,/i.test(url)) {
    const base64 = url.slice(url.indexOf(',') + 1);
    if (base64.length > 4 * Math.ceil(maxBytes / 3)) throw new Error(tooLarge);
    return Buffer.from(base64, 'base64');
  }
  if (/^https?:\/\//i.test(url)) {
    const result = await hardenedFetch(url, {
      timeoutMs: 60_000, maxBytes, allowContentTypes: ['image/', 'application/octet-stream'],
    }).catch(() => { throw new Error('豆包参考图下载失败，请先将图片导入项目。'); });
    if (result.truncated) throw new Error(tooLarge);
    return result.bytes;
  }
  // No file:// or raw path passthrough. Only the owning project's asset resolver may open local files.
  const file = absolutePathFromLocalAssetUrl(url, projectId);
  if (!file) throw new Error('豆包参考图无法读取，请将图片导入当前项目后重试。');
  if ((await fs.stat(file)).size > maxBytes) throw new Error(tooLarge);
  return fs.readFile(file);
}

/** Validate every input before the first upload. Never silently submit a partial edit or text-only fallback. */
export async function readDoubaoReferenceImages(urls: readonly string[], projectId: string, lazy = false): Promise<DoubaoReferenceImage[]> {
  const images: DoubaoReferenceImage[] = [];
  let retained = 0;
  for (const url of urls) {
    const bytes = await referenceBytes(url, projectId);
    if (bytes.length > maxBytes) throw new Error(tooLarge);
    const mimeType = sniffMediaContentType(bytes.subarray(0, 64));
    if (!mimeType || !validImage(bytes, mimeType))
      throw new Error('豆包参考图仅支持 PNG、JPEG 或 WebP 图片，请检查参考图文件。');
    if (lazy && url.startsWith('oxlyc-local://')) {
      images.push({ mimeType, readBase64: verifiedFileReader(url, projectId, bytes) });
    } else {
      // An external URL can change between validation and upload. Keep its exact
      // bytes, with the same memory budget as six full-sized image references.
      retained += bytes.length;
      if (retained > 6 * maxBytes) throw new Error('外部参考图合计超过 120 MB，请先将图片导入当前项目。');
      images.push({ mimeType, base64: bytes.toString('base64') });
    }
  }
  return images;
}
