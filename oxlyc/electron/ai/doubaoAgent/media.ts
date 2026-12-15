import { hardenedFetch } from '../../hardenedFetch';
import { sniffMediaContentType } from '../../assets/sniffMediaContentType';
import type { NativeMediaKind } from '../nativeMedia/contract';
import type { NativeParameterValues } from '../nativeMedia/parameters';
import { submitDoubaoMedia } from './runtime';
import { inDoubaoProjectChat, type DoubaoMediaTurn } from './projectChat';

type ReferenceBytes = { base64: string; readBase64?: never } | { base64?: never; readBase64: () => Promise<string> };
export type DoubaoReferenceImage = { mimeType: string } & ReferenceBytes;
export type DoubaoReferenceClip = DoubaoReferenceImage & { durationSeconds: number; width?: number; height?: number };
export type DoubaoReferenceInputs = {
  referenceImages?: DoubaoReferenceImage[];
  referenceVideos?: DoubaoReferenceClip[];
  referenceAudios?: DoubaoReferenceClip[];
};

export type DoubaoMediaInput = {
  expectedAccount: string;
  previousTurn?: DoubaoMediaTurn;
  kind: NativeMediaKind;
  prompt: string;
  model: string;
  parameters: NativeParameterValues;
  signal: AbortSignal;
  onSubmitted?: (conversationId: string) => void;
} & DoubaoReferenceInputs;

function mediaExtension(bytes: Buffer, kind: NativeMediaKind) {
  if (bytes.length < 32) return;
  const type = sniffMediaContentType(bytes.subarray(0, 64));
  if (kind === 'video') return type === 'video/mp4' ? '.mp4' as const : undefined;
  if (type === 'image/png') return '.png' as const;
  if (type === 'image/jpeg') return '.jpg' as const;
  if (type === 'image/webp') return '.webp' as const;
}

// The desktop returns short-lived URLs. Never store them in the job or forward
// credentials. Accept only a native creation hosted on a Doubao media CDN.
async function downloadMedia(url: string, kind: NativeMediaKind) {
  const target = new URL(url);
  if (target.protocol !== 'https:' || target.username || target.password || target.port ||
      !/\.(?:doubao\.com|byteimg\.com|bytecdn\.cn|doubaocdn\.com|bytevcloud\.com|volccdn\.com|ibytedtos\.com|douyinvod\.com)$/.test(target.hostname)) {
    throw new Error('Unexpected media origin');
  }
  const image = kind === 'image';
  const { bytes, truncated } = await hardenedFetch(target.href, {
    allowRedirect: false, timeoutMs: image ? 60_000 : 180_000, maxBytes: (image ? 50 : 500) * 1024 * 1024,
    allowContentTypes: [image ? 'image/' : 'video/', 'application/octet-stream'],
  });
  const extension = !truncated && mediaExtension(bytes, kind);
  if (!extension) throw new Error('Invalid media');
  return { bytes, extension };
}

export async function runDoubaoMedia({ projectId, ...input }: Omit<DoubaoMediaInput, 'previousTurn'> & { projectId: string }) {
  input.signal.throwIfAborted();
  const { url, fallbackUrl, conversationId, actualModel } = await inDoubaoProjectChat(
    { projectId, expectedAccount: input.expectedAccount, signal: input.signal },
    previousTurn => submitDoubaoMedia({ ...input, previousTurn }),
  );
  // A second download is allowed only for the same creation, never a new generation.
  const urls = input.kind === 'image' && fallbackUrl && fallbackUrl !== url ? [url, fallbackUrl] : [url];
  for (const candidate of urls) {
    input.signal.throwIfAborted();
    const media = await downloadMedia(candidate, input.kind).catch(() => null);
    input.signal.throwIfAborted();
    if (media) return { ...media, conversationId, actualModel };
  }
  throw new Error('豆包已生成，但未能下载有效的原始文件。请在豆包查看本次会话，避免重复消耗额度。');
}
