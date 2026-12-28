import { hardenedFetch } from '../../hardenedFetch';
import { sniffMediaContentType } from '../../assets/sniffMediaContentType';
import type { DoubaoMediaProgress, NativeMediaKind } from '../nativeMedia/contract';
import type { NativeParameterValues } from '../nativeMedia/parameters';
import { resumeDoubaoMedia, submitDoubaoMedia } from './runtime';
import { inDoubaoProjectChat, type DoubaoMediaTurn } from './projectChat';

type ReferenceBytes = { base64: string; readBase64?: never } | { base64?: never; readBase64: () => Promise<string> };
export type DoubaoReferenceImage = { mimeType: string; sha256: string } & ReferenceBytes;
export type DoubaoReferenceClip = DoubaoReferenceImage & { durationSeconds: number; width?: number; height?: number };
export type DoubaoReferenceInputs = {
  referenceImages?: DoubaoReferenceImage[];
  referenceVideos?: DoubaoReferenceClip[];
  referenceAudios?: DoubaoReferenceClip[];
};

type MediaProof = { modelName: string; controls: NativeParameterValues; attachmentDigest: string; messageDigest?: string; previousRunId?: string };
export type DoubaoConfirmation = { localMessageId: string; runId?: string; replyId: string; token: string };
export type DoubaoMediaReceipt = { expectedAccount: string; turn: DoubaoMediaTurn; proof: MediaProof; confirmation?: DoubaoConfirmation };
export type DoubaoResumeOptions = {
  onRecovered?: (turn: DoubaoMediaTurn) => void;
  confirmationToken?: string;
  onConfirmation?: (record: DoubaoConfirmation) => void;
};
export type DoubaoMediaInput = {
  expectedAccount: string;
  previousTurn?: DoubaoMediaTurn;
  kind: NativeMediaKind;
  prompt: string;
  model: string;
  parameters: NativeParameterValues;
  signal: AbortSignal;
  // An empty runId means dispatch started but the native acknowledgement is not yet known.
  onDispatch?: (turn: DoubaoMediaTurn, proof: MediaProof) => void;
  onSubmitted?: (conversationId: string, turn?: DoubaoMediaTurn, proof?: MediaProof) => void;
  onProgress?: (state: DoubaoMediaProgress) => void;
  onConversationMode?: (mode: 'chat' | 'work') => void;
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
  const legacyReferenceKeys = [
    ...(input.referenceImages ?? []).map(file => 'image:' + file.sha256),
    ...(input.referenceVideos ?? []).map(file => 'video:' + file.sha256),
    ...(input.referenceAudios ?? []).map(file => 'audio:' + file.sha256),
  ];
  const result = await inDoubaoProjectChat(
    { projectId, expectedAccount: input.expectedAccount, signal: input.signal, legacyReferenceKeys },
    (previousTurn, remember) => submitDoubaoMedia({ ...input, previousTurn,
      onSubmitted: (conversationId, turn, proof) => {
        if (turn?.conversationId === conversationId) remember?.(turn);
        input.onSubmitted?.(conversationId, turn, proof);
      },
    }),
  );
  return downloadResult(input, result);
}

export async function retrieveDoubaoMedia(input: Pick<DoubaoMediaInput, 'kind' | 'signal' | 'onProgress' | 'onConversationMode'> & DoubaoResumeOptions, receipt: DoubaoMediaReceipt) {
  const result = await resumeDoubaoMedia({ ...receipt, kind: input.kind, onProgress: input.onProgress,
    onRecovered: input.onRecovered, confirmationToken: input.confirmationToken, onConfirmation: input.onConfirmation,
    onConversationMode: input.onConversationMode }, input.signal);
  return downloadResult(input, result);
}

async function downloadResult(input: Pick<DoubaoMediaInput, 'kind' | 'signal'>,
  { url, fallbackUrl, conversationId, actualModel, referenceMismatch }: Awaited<ReturnType<typeof submitDoubaoMedia>>) {
  // A second download is allowed only for the same creation, never a new generation.
  const urls = input.kind === 'image' && fallbackUrl && fallbackUrl !== url ? [url, fallbackUrl] : [url];
  for (const candidate of urls) {
    input.signal.throwIfAborted();
    const media = await downloadMedia(candidate, input.kind).catch(() => null);
    input.signal.throwIfAborted();
    if (media) return { ...media, conversationId, actualModel, referenceMismatch: input.kind === 'image' && referenceMismatch === true };
  }
  throw Object.assign(new Error('豆包已生成，但未能下载有效的原始文件。请重新拉取原任务，避免重复消耗额度。'),
    { code: 'DOUBAO_MEDIA_PENDING' });
}
