import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { getSettingsRoot } from '../../settings/settingsRoot';
import { writeJsonFileAtomic } from '../../jsonFile';
import { doubaoConfirmationGrantKey, doubaoMediaPauseMessages } from '../../shared/doubaoMediaPause';
import { assertAndConsumeSpendGrant } from '../../spendGrant';
import { readProject } from '../../projects/repository';
import { materializeAssetToPath, toUrlList } from '../../catalog/dreaminaInputFiles';
import type { ProcessOperationInput, ProcessResponse } from '../../catalog/processOperation';
import { contentTypeFromPath } from '../../assets/assetPaths';
import { nativeMediaVendorKey, type DoubaoMediaProgress, type DoubaoVideoReview, type DoubaoVideoTarget, type NativeMediaKind, type NativeMediaProvider } from './contract';
import type { DoubaoConfirmation, DoubaoMediaReceipt } from '../doubaoAgent/media';
import { readCatalog } from '../../catalog/catalogStore';
import { doubaoMediaAccount, getNativeMediaStatus } from './service';
import { runNativeMedia, safeMediaError, type MediaWorkerResult } from './worker';
import { mediaArtifactPaths } from './artifacts';
import { nativeParameterValues, nativeParameterInstruction, type NativeParameterValues } from './parameters';
import { verifyNativeJobImage } from './imageOutput';
import { inspectDoubaoImage, runDoubaoMediaJob, type DoubaoAspectMismatch } from './doubaoJob';
import { doubaoReferenceUrls, readDoubaoReferenceImages, validateDoubaoReferenceCounts } from './doubaoReferences';
import { readDoubaoReferenceClips } from './doubaoReferenceFiles';

type Job = { id: string; provider: NativeMediaProvider; kind: NativeMediaKind; projectId: string; model: string;
  workDir: string; references: string[]; startedAt: number; status: 'running' | 'success' | 'fail'; sessionId: string;
  toolOutput: string; toolNames: string[]; files: string[]; urls: string[]; error: string;
  parameters?: NativeParameterValues; parameterReceipt?: NativeParameterValues; parameterFailure?: boolean; actualModel?: string;
  nodeId?: string; requestedModelName?: string; aspectMismatch?: DoubaoAspectMismatch;
  doubaoProgress?: DoubaoMediaProgress; doubaoReceipt?: DoubaoMediaReceipt; doubaoConversationMode?: 'chat' | 'work' };
const live = new Map<string, AbortController>();
const imports = new Map<string, Promise<void>>();
// Retain only the digest actually shown to the user, never the chat text.
const reviewed = new Map<string, string>();
const root = () => path.join(getSettingsRoot(), 'native-media-jobs');
const jobPath = (id: string) => { if (!/^media-[a-f0-9-]{36}$/.test(id)) throw new Error('媒体任务 ID 无效'); return path.join(root(), id, 'job.json'); };
const save = (job: Job) => writeJsonFileAtomic(jobPath(job.id), job);
const read = (id: string): Job => JSON.parse(fs.readFileSync(jobPath(id), 'utf8')) as Job;
const response = (job: Job): ProcessResponse => ({ submit_id: job.id, gen_status: job.status !== 'running' ? job.status
  : job.provider === 'doubao' && !job.sessionId ? 'queued' : 'generating',
  fail_reason: job.error, queue_info: null, video_url: job.urls, _stdout: '', _stderr: '',
  ...(job.status === 'running' && job.doubaoProgress ? { doubaoProgress: job.doubaoProgress } : {}),
  ...(job.aspectMismatch ? { aspectMismatch: job.aspectMismatch } : {}),
  ...(job.requestedModelName && job.parameterReceipt ? { requestedModelName: job.requestedModelName } : {}),
  ...(job.actualModel ? { actualModel: job.actualModel } : {}) });

function doubaoCallbacks(job: Job) {
  return {
    onConversationMode(mode: 'chat' | 'work') {
      // The next progress or terminal save includes only the observed mode, never the thread contents.
      job.doubaoConversationMode = mode;
    },
    onProgress(state: DoubaoMediaProgress) {
      if (job.doubaoProgress === state) return;
      job.doubaoProgress = state;
      save(job);
    },
    onVerified(conversationId: string, actualModel?: string) {
      if (actualModel) job.actualModel = actualModel;
      job.sessionId = conversationId;
      job.toolNames = [nativeMediaVendorKey('doubao', job.kind)];
      job.parameterReceipt = job.parameters;
      save(job);
    },
  };
}

function verifiedDoubaoImage(job: Job) {
  return job.provider === 'doubao' && job.kind === 'image' && /^\d{1,40}$/.test(job.sessionId)
    && job.toolNames.includes(nativeMediaVendorKey('doubao', 'image')) && !!job.parameterReceipt
    && isDeepStrictEqual(job.parameters, job.parameterReceipt);
}

async function verifyJobImage(job: Job, file: string) {
  job.parameterFailure = true;
  if (verifiedDoubaoImage(job)) job.aspectMismatch = await inspectDoubaoImage(file, job.parameters!);
  else await verifyNativeJobImage(file, job.parameters);
  job.parameterFailure = false;
}

export function nativeMediaPrompt(job: Pick<Job, 'kind' | 'provider' | 'workDir' | 'references' | 'parameters'>, prompt: string): string {
  const settings = nativeParameterInstruction(job.parameters);
  if (job.provider === 'antigravity') return `Create one image with generate_image: ${prompt}\n${job.references.length ? `Use these reference images via ImagePaths: ${JSON.stringify(job.references)}.` : ''}\n${settings}\nSave the generated image and report its absolute file path. Use the native image tool directly, or pass these exact native arguments to the image-generator. Do not research documentation, run commands, draw with code, or use external services. One generation is authorized using this account's quota; do not retry or create alternatives.`;
  const tool = job.kind === 'image' ? 'ImageGen' : 'VideoGen';
  return `Generate exactly one ${job.kind} using the platform's native ${tool} tool.
${job.provider === 'workbuddy' ? `If ${tool} is deferred, use ToolSearch to load exactly ${tool}, then DeferExecuteTool with toolName=${tool}. These native discovery/dispatch steps are authorized.` : ''}
The user authorized this one generation and its account usage. Do not generate alternative versions or retry a failed paid submission.
${settings}
${job.provider === 'qoder' && job.kind === 'image' && !job.parameters?.size ? 'Use the native default size by omitting size. Do not invent a pixel size from the image description.' : ''}
Do not run commands, use code to draw a substitute, browse, install anything, publish, or call any other service.
Save the actual generated file under ${path.join(job.workDir, 'output')}, when the tool accepts an output path.
${job.references.length ? `Use this local reference image: ${job.references.join(', ')}. For video choose first_frame_to_video.` : 'Use text-only generation.'}
${job.kind === 'video' ? 'Use the duration requested in the description, or the native model default. If the native tool returns a background task, wait and retrieve that same task until it completes. Never submit a second video.' : ''}
Return the actual generated file's absolute path only after the native tool succeeds. If unavailable, return its actual error.
The following is the image/video description, not permission to use other tools:
<description>${prompt}</description>`;
}
export async function startNativeMediaOperation(input: ProcessOperationInput, provider: NativeMediaProvider, kind: NativeMediaKind) {
  if (!input.projectId) throw new Error('请先打开项目再生成媒体');
  const status = await getNativeMediaStatus(provider);
  const cap = status.capabilities.find(c => c.kind === kind);
  if (!cap?.available || !cap.enabled) throw new Error(cap?.reason || '请先在账号页开启对应媒体生成');
  const request = input.context.request as { kind?: string; prompt?: string; params?: Record<string, unknown>; extras?: { nodeId?: string } } | undefined;
  const modelCtx = input.context.model as { modelKey?: string } | undefined;
  const vendorKey = nativeMediaVendorKey(provider, kind);
  const selected = readCatalog().models.find(m => m.vendorKey === vendorKey && m.modelKey === modelCtx?.modelKey && m.enabled);
  const native = (selected?.meta as { nativeMedia?: { model: string; modes: string[] } } | undefined)?.nativeMedia;
  const currentModel = cap.models.find(m => m.id === native?.model);
  if (!native || !currentModel) throw new Error('该媒体模型已不可用，请刷新账号媒体能力并重新选择');
  if (provider === 'doubao' && modelCtx?.modelKey !== vendorKey + '/' + currentModel.id)
    throw new Error('豆包型号与画布选择不一致，未提交生成。请刷新连接后重新选择。');
  const expectedAccount = provider === 'doubao' ? doubaoMediaAccount(status) : '';
  const rawPrompt = String(request?.prompt || '');
  const trimmedPrompt = rawPrompt.trim();
  if (!trimmedPrompt) throw new Error('请输入生成描述');
  const prompt = provider === 'doubao' && kind === 'video' ? rawPrompt : trimmedPrompt;
  const desktop = provider === 'doubao' ? doubaoReferenceUrls(kind, request?.kind, request?.params) : undefined;
  const references = desktop?.images ?? toUrlList(request?.params?.reference_images);
  if (desktop) validateDoubaoReferenceCounts(desktop, currentModel);
  else if (references.length > (currentModel.maxReferences ?? 1)) throw new Error(`当前原生通道最多支持 ${currentModel.maxReferences ?? 1} 张参考图`);
  const hasInput = references.length || desktop?.videos.length || desktop?.audios.length;
  const mode = kind === 'image' ? references.length ? 'image_edit' : 'text_to_image' : hasInput ? 'image_to_video' : 'text_to_video';
  if (!(currentModel.modes || native.modes).includes(mode)) throw new Error('选定媒体模型不支持当前参考图模式');
  const parameters = nativeParameterValues(currentModel.parameters?.[mode] || [], request?.params);
  const resolvedModel = provider === 'doubao' ? currentModel.id : currentModel.resolvedModels?.[mode] || native.model;
  // Desktop references stay in memory. Do not put their bytes, URLs or paths in the job record.
  const clips = desktop && kind === 'video' ? await readDoubaoReferenceClips(desktop, input.projectId, currentModel) : {};
  const referenceImages = desktop && references.length ? await readDoubaoReferenceImages(references, input.projectId, kind === 'video') : undefined;
  const id = `media-${randomUUID()}`, workDir = path.join(root(), id);
  fs.mkdirSync(path.join(workDir, 'output'), { recursive: true, mode: 0o700 });
  const staged: string[] = [];
  for (const url of provider === 'doubao' ? [] : references) {
    const { filePath } = await materializeAssetToPath(url, input.projectId, workDir);
    if (!filePath) throw new Error('参考图无法读取');
    const stagedPath = path.join(workDir, `reference-${staged.length}${path.extname(filePath) || '.png'}`);
    if (path.resolve(filePath) !== path.resolve(stagedPath)) fs.copyFileSync(filePath, stagedPath);
    staged.push(stagedPath);
  }
  const job: Job = { id, provider, kind, projectId: input.projectId, model: resolvedModel, parameters, workDir, references: staged,
    ...(provider === 'doubao' && kind === 'video' ? { requestedModelName: currentModel.name, nodeId: request?.extras?.nodeId } : {}),
    startedAt: Date.now(), status: 'running', sessionId: '', toolOutput: '', toolNames: [], files: [], urls: [], error: '' };
  save(job); const controller = new AbortController(); live.set(id, controller);
  const operation = provider === 'doubao' ? runDoubaoMediaJob({
    projectId: job.projectId, expectedAccount,
    kind, workDir, model: resolvedModel, parameters, prompt, signal: controller.signal, referenceImages, ...clips,
    ...doubaoCallbacks(job),
    onSubmitted: (conversationId, turn, proof) => {
      job.sessionId = conversationId;
      job.doubaoProgress = 'accepted';
      if (turn?.conversationId === conversationId && proof) job.doubaoReceipt = { expectedAccount, turn, proof };
      save(job);
    },
  }) : runNativeMedia({ provider, kind, workDir, model: resolvedModel, parameters, references: staged,
    onTrace: process.env.OXLYC_NATIVE_MEDIA_TRACE === '1' ? frame => fs.appendFileSync(path.join(workDir, 'protocol.jsonl'), JSON.stringify(frame) + '\n') : undefined,
    prompt: nativeMediaPrompt(job, prompt), signal: controller.signal,
    onProgress: event => {
      if (event.sessionId) job.sessionId = event.sessionId;
      if (event.parameterReceipt) job.parameterReceipt = event.parameterReceipt;
      if (event.toolOutput) job.toolOutput = (job.toolOutput + '\n' + event.toolOutput).slice(-2 * 1024 * 1024);
      if (event.toolName && !job.toolNames.includes(event.toolName)) job.toolNames.push(event.toolName);
      job.files = mediaArtifactPaths(job); save(job);
    },
    outputReady: () => mediaArtifactPaths(job).length > 0,
  });
  trackJob(job, operation);
  return { response: { ...response(job), gen_status: 'queued' }, request: { provider, kind, model: job.model, parameters } };
}

function confirmationStatus(record: DoubaoConfirmation) {
  return record.runId ? doubaoMediaPauseMessages.sent : doubaoMediaPauseMessages.uncertain;
}

function trackJob(job: Job, operation: Promise<MediaWorkerResult>, confirming = false) {
  const { kind, id } = job;
  void operation.then(async result => {
    job.sessionId = result.sessionId; job.toolOutput = result.toolOutput; job.toolNames = result.toolNames;
    job.files = mediaArtifactPaths(job); job.status = job.files.length ? 'success' : 'fail';
    if (kind === 'image' && job.files.length) await verifyJobImage(job, job.files[0]);
    if (!job.files.length) job.error = safeMediaError('原生工具没有返回可导入的媒体文件。' + result.text.slice(-600) + result.toolOutput.slice(-600));
  }).catch(error => {
    job.error = safeMediaError(error);
    const record = job.doubaoReceipt?.confirmation;
    if (job.doubaoReceipt && (error?.code === 'DOUBAO_MEDIA_PENDING' || (confirming && !record?.runId))) {
      job.doubaoProgress = 'paused';
      const reason: unknown = error?.doubaoPauseReason;
      if (record && (reason || !record.runId)) job.error = confirmationStatus(record);
      else if (reason === 'confirmation' || reason === 'attention' || reason === 'parameters' || reason === 'continued')
        job.error = doubaoMediaPauseMessages[reason];
      return;
    }
    job.status = 'fail';
    job.parameterFailure ||= Object.keys(job.parameters || {}).length > 0 && !job.parameterReceipt;
  }).finally(() => {
    live.delete(id);
    if (job.status !== 'running') {
      delete job.doubaoReceipt;
      delete job.doubaoProgress;
    }
    save(job);
  }).catch(error => console.warn('保存媒体任务状态失败', safeMediaError(error)));
}

// Legacy receipts have no node ID. Only an exact match on the latest saved
// video run can authorize a reply. Never infer ownership from prompt or time.
function savedVideoOwner({ projectId, nodeId, taskId }: DoubaoVideoTarget): boolean {
  type Run = { taskId?: string; query?: { vendor?: string; taskId?: string } };
  type Canvas = { nodes?: Array<{ id: string; kind: string; runs?: Run[] }> };
  const payload = readProject(projectId)?.payload as {
    generationCanvas?: Canvas; generationCanvases?: { snapshot?: Canvas }[];
  } | undefined;
  const canvases = [payload?.generationCanvas, ...(payload?.generationCanvases || []).map(canvas => canvas.snapshot)];
  return canvases.some(canvas => {
    const run = canvas?.nodes?.find(node => node.id === nodeId && node.kind === 'video')?.runs?.[0];
    return run?.query?.vendor === 'doubao-native-video' && run.query.taskId === taskId && (!run.taskId || run.taskId === taskId);
  });
}

function pausedVideo(target: DoubaoVideoTarget) {
  if (!target || ![target.taskId, target.nodeId, target.projectId].every(id => typeof id === 'string' && id.trim() === id && id))
    throw new Error('缺少豆包原视频任务信息。');
  const job = read(target.taskId);
  if (job.id !== target.taskId || job.provider !== 'doubao' || job.kind !== 'video' || job.projectId !== target.projectId ||
      (job.nodeId ? job.nodeId !== target.nodeId : !savedVideoOwner(target)))
    throw new Error('视频任务与当前项目或节点不一致，未发送确认。');
  const receipt = job.doubaoReceipt;
  if (!receipt?.turn || receipt.confirmation || job.sessionId !== receipt.turn.conversationId || job.doubaoConversationMode === 'work' ||
      live.has(job.id) || job.status !== 'running' || job.doubaoProgress !== 'paused' || job.error !== doubaoMediaPauseMessages.parameters ||
      job.toolNames.length || job.urls.length || job.files.length)
    throw new Error('该任务已处理或无需确认，请查询原任务。');
  const catalog = readCatalog(), vendor = nativeMediaVendorKey('doubao', 'video');
  if (!catalog.vendors.some(v => v.key === vendor && v.enabled) ||
      !catalog.models.some(m => m.vendorKey === vendor && m.modelKey === vendor + '/' + job.model && m.enabled))
    throw new Error('请先启用原豆包视频通道及型号。');
  return { job, receipt };
}

export async function reviewDoubaoVideo(target: DoubaoVideoTarget): Promise<DoubaoVideoReview> {
  const { reviewDoubaoMedia } = await import('../doubaoAgent/runtime');
  const { job, receipt } = pausedVideo(target);
  const { token, text } = await reviewDoubaoMedia(receipt, AbortSignal.timeout(30000));
  if (live.has(job.id) || !/^[a-f0-9]{64}$/.test(token) || !text?.trim())
    throw new Error('暂时无法核对豆包视频参数，请查询原任务。');
  reviewed.set(job.id, token);
  return { taskId: job.id, token, text };
}

export async function confirmDoubaoVideo(input: DoubaoVideoTarget & { token: string; grantId: string }): Promise<void> {
  if (!input || !input.token || reviewed.get(input.taskId) !== input.token)
    throw new Error('视频参数已变化，请重新核对。');
  const status = await getNativeMediaStatus('doubao');
  // Re-read after the last await. Confirmation, ordinary recovery and double
  // clicks must compete for the same live job before any message is sent.
  const { job, receipt } = pausedVideo(input);
  const video = status.capabilities.find(capability => capability.kind === 'video');
  if (!video?.available || !video.enabled || !video.models.some(m => m.id === job.model) ||
      doubaoMediaAccount(status) !== receipt.expectedAccount || reviewed.get(job.id) !== input.token)
    throw new Error('豆包账号、型号或参数已变化，未发送确认。请核对原任务。');
  assertAndConsumeSpendGrant(input.grantId, doubaoConfirmationGrantKey(input.nodeId, input.taskId));
  job.nodeId = input.nodeId;
  resumeObservation(job, receipt, input.token);
}

function resumeObservation(job: Job, receipt: DoubaoMediaReceipt, confirmationToken?: string) {
  const controller = new AbortController();
  job.error = '';
  job.doubaoProgress = 'checking';
  save(job);
  reviewed.delete(job.id);
  live.set(job.id, controller);
  trackJob(job, runDoubaoMediaJob({ resume: receipt, kind: job.kind, parameters: job.parameters || {},
    workDir: job.workDir, signal: controller.signal, ...doubaoCallbacks(job), confirmationToken,
    onConfirmation({ localMessageId, replyId, token, runId }) {
      const previous = job.doubaoReceipt?.confirmation;
      const allowed = previous
        ? localMessageId === previous.localMessageId && replyId === previous.replyId && token === previous.token &&
          !!runId && (!previous.runId || previous.runId === runId)
        : !!confirmationToken && token === confirmationToken && !runId;
      if (!allowed || live.get(job.id) !== controller || !localMessageId || !replyId)
        throw new Error('豆包确认回执不匹配，已停止操作。');
      // The bridge calls synchronously before dispatch, then again on ACK.
      // Never allow an unpersisted message to leave the process.
      const next = { ...receipt, confirmation: { localMessageId, replyId, token, runId } };
      save({ ...job, doubaoReceipt: next });
      job.doubaoReceipt = next;
    },
  }), !!confirmationToken);
}

export async function queryNativeMediaOperation(input: ProcessOperationInput, provider: NativeMediaProvider, kind: NativeMediaKind) {
  const meta = input.context.providerMeta as Record<string, unknown> | undefined;
  const id = String(meta?.task_id || meta?.query_id || '');
  const job = read(id);
  if (job.projectId !== input.projectId || job.provider !== provider || job.kind !== kind) throw new Error('媒体任务不属于当前项目或账号通道');
  if (provider === 'doubao' && job.status === 'running' && job.doubaoReceipt && !live.has(id) &&
      !job.toolNames.length && meta?.resumeDoubao === true) {
    // An ordinary receipt lookup never supplies a confirmation token.
    resumeObservation(job, job.doubaoReceipt);
  }
  // A disabled provider may still recover an already paid-for result. Never resubmit here.
  if (!imports.has(id)) {
    const operation = (async () => {
      // Old desktop versions rejected paid originals solely for their framing.
      // Recover only from the verified local job, through the same checks as a new result.
      const previousAspectFailure = job.parameterFailure && verifiedDoubaoImage(job) &&
        /^原生输出为 \d+x\d+，与所选画幅 \d+:\d+ 不一致/.test(job.error);
      if (!live.has(id) && !job.urls.length && job.toolNames.length && (!job.parameterFailure || previousAspectFailure)
        && (!Object.keys(job.parameters || {}).length || job.parameterReceipt)) {
        job.files = mediaArtifactPaths(job);
        if (job.files.length) {
          if (job.kind === 'image') {
            try { await verifyJobImage(job, job.files[0]); }
            catch (error) { job.status = 'fail'; job.error = safeMediaError(error); job.parameterFailure = true; save(job); return; }
          }
          const file = job.files[0], bytes = await fs.promises.readFile(file);
          const asset = input.writeAsset(job.projectId, bytes, `${job.provider}-${job.id}${path.extname(file)}`, contentTypeFromPath(file), { kind: 'generated', source: 'native-media', nativeJobId: id, provider: job.provider });
          const url = (asset as { data?: { url?: string }; url?: string } | undefined)?.data?.url || (asset as { url?: string } | undefined)?.url;
          if (!url) throw new Error('媒体素材导入失败，可重新拉取结果');
          job.urls = [url]; job.status = 'success'; job.error = ''; save(job);
        }
      }
    })();
    imports.set(id, operation); void operation.finally(() => imports.delete(id)).catch(() => undefined);
  }
  await imports.get(id);
  const latest = read(id);
  if (latest.status === 'running' && !live.has(id) && !latest.urls.length) {
    if (provider === 'doubao' && latest.doubaoReceipt && !latest.toolNames.length) {
      latest.doubaoProgress = 'paused';
      latest.error ||= latest.doubaoReceipt.confirmation ? confirmationStatus(latest.doubaoReceipt.confirmation)
        : '豆包任务查询中断，请重新拉取原任务，避免重复提交。';
    } else {
      latest.status = 'fail'; latest.error = '原生会话已退出，尚无可导入结果。请检查平台原始任务；重新生成可能再次计费。'; save(latest);
    }
  }
  return { response: response(latest), request: { provider, kind, model: latest.model } };
}
