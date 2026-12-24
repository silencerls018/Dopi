import { createHash } from 'node:crypto';
import { resolveApp, withApp } from './upstream/app.mjs';
import { cdpStatus, findChatTarget, CdpClient } from './upstream/cdp.mjs';
import { AUTOMATIC_MODEL_PROTOCOL, evaluateWithWatchdog, sendChatCompletion, switchConversationModel } from './upstream/protocol.mjs';
import { storedConversationMode } from './conversation-mode.mjs';
import { inspectCompatibility } from './compatibility.mjs';
import { accountModelsFromClient } from './models.mjs';
import { imRequest, waitTurn, stopTurn, readTurn } from './upstream/turns.mjs';
import { hasNativeActions } from './native-actions.mjs';
import { readCanvasDispatchReply } from './canvas-reconcile.mjs';
import { collectMedia, recoverMediaTurn, generateMedia, readMediaOptions, reviewVideoConfirmation } from './media.mjs';

const endpoint = 'http://127.0.0.1:9225';
const fingerprint = value => createHash('sha256').update(String(value)).digest('hex');
const connections = new Set();
function context(options) {
  return resolveApp('doubao', {DOUBAO_APP:options.executablePath, DOUBAO_DATA_DIR:options.dataDir, DOUBAO_CDP_ENDPOINT:endpoint});
}
async function connect() {
  const status=await cdpStatus(endpoint,4000);
  if(!status.available) throw new Error(status.identityMismatch ? '豆包调试端点身份不匹配，请检查 9225 端口。' : '豆包本机连接不可用。请从豆包菜单或托盘完整退出，再点“启动豆包连接”；只关闭窗口可能仍在后台运行。');
  const target=await findChatTarget(endpoint,4000);
  const url=new URL(target.webSocketDebuggerUrl);
  if(url.protocol!=='ws:'||url.hostname!=='127.0.0.1'||url.port!=='9225') throw new Error('豆包调试端点身份不匹配。');
  const client=new CdpClient(url.href);
  // Closing before the socket opens does not guarantee an error event.
  let timer;
  try {
    await Promise.race([client.connect(), new Promise((_, reject) => {
      timer=setTimeout(()=>reject(new Error('豆包本机连接不可用，连接超时。')),5000);
    })]);
  } catch (error) {
    client.close();
    throw error;
  } finally { clearTimeout(timer); }
  connections.add(client);
  return client;
}
function close(client) { connections.delete(client); client.close(); }
async function identity(client) {
  // Bound the account read itself, including the last check after menu discovery.
  // Media generation and observation have their own independent deadlines.
  const uid=await evaluateWithWatchdog(client,'localStorage.getItem("flow_tea_user_id")',5000);
  if(!uid||uid==='0') throw new Error('请先在豆包客户端登录，再刷新检测。');
  return fingerprint(uid);
}
async function assertAccount(client, expected) {
  if(!expected || await identity(client)!==expected) throw new Error('豆包登录账号已变化，请刷新检测后重试；未复用原会话。');
}
export async function connectionStatus(options) {
  return withApp(context(options), () => cdpStatus(endpoint, 1500));
}

// Media does not require the chat model menu or an existing user conversation.
async function withMediaClient(options, signal, work) {
  return withApp(context(options), async () => {
    signal?.throwIfAborted();
    const client = await connect();
    const abort = () => close(client);
    const timer = setTimeout(abort, 18000);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      signal?.throwIfAborted();
      const account = await identity(client);
      const { version } = await inspectCompatibility(client, signal);
      const check = async () => {
        signal?.throwIfAborted();
        await assertAccount(client, account);
      };
      await check();
      clearTimeout(timer);
      return await work(client, { account, version }, check);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      close(client);
    }
  });
}
export function probeMedia(options) {
  return withMediaClient(options, undefined, async (client, status, check) => {
    const options = await readMediaOptions(client);
    await check();
    return { ...status, options };
  }).catch(cause => {
    if (cause?.code !== 'timeout') throw cause;
    throw Object.assign(new Error('豆包账号验证超时，请稍后刷新。', { cause }), { code: 'DOUBAO_MENU_UNAVAILABLE' });
  });
}
export function runMedia(options, signal, onSubmitted) {
  return withMediaClient(options, signal, (client, status, check) => {
    if (status.account !== options.expectedAccount) throw new Error('豆包账号已切换，任务未提交。请确认账号后再生成。');
    return generateMedia(client, options, signal, check, onSubmitted);
  });
}
async function withAcceptedMedia(options, signal, work, pending = false) {
  const { expectedAccount, turn, proof, kind } = options;
  if (!/^\d{1,40}$/.test(turn?.conversationId) || (!pending && !/^\d{1,40}$/.test(turn.runId)) ||
      !/^[\w-]{1,128}$/.test(turn.localMessageId || '') || !/^[a-f0-9]{64}$/.test(proof?.attachmentDigest) ||
      !proof.controls?.model || !proof.controls.ratio || !proof.modelName ||
      (kind === 'video' && !proof.controls.duration)) throw new Error('豆包原任务回执不完整，无法安全找回。');
  let connected = false;
  try {
    return await withMediaClient(options, signal, (client, status, check) => {
      if (status.account !== expectedAccount) throw new Error('account mismatch');
      connected = true;
      return work(client, check);
    });
  } catch (error) {
    signal.throwIfAborted();
    if (connected) throw error;
    throw Object.assign(new Error('请连接提交原任务时的豆包账号，再重新拉取结果。'), { code: 'DOUBAO_MEDIA_PENDING' });
  }
}
export function reviewMedia(options, signal) {
  return withAcceptedMedia({ ...options, kind: 'video' }, signal, (client, check) =>
    reviewVideoConfirmation(client, options.turn, options.proof, signal, check));
}
// Only the separate, spend-authorized button supplies a confirmation token.
// Reopening a receipt (including a lost ACK) never dispatches a message.
export async function resumeMedia(options, signal) {
  const { turn, proof, kind, onProgress, onConversationMode, confirmation, confirmationToken, onConfirmation } = options;
  const pending = turn?.runId === '' && !!proof?.messageDigest;
  if (pending && (!turn.conversationId || confirmation || confirmationToken !== undefined))
    throw Object.assign(new Error('豆包提交结果尚未确认，请在豆包检查原任务，避免重复消耗额度。'), { code: 'DOUBAO_MEDIA_PENDING' });
  return withAcceptedMedia(options, signal, async (client, check) => {
    const original = pending ? await recoverMediaTurn(client, turn, kind, proof, signal, check, options.onRecovered) : turn;
    return collectMedia(client, original, kind, proof, signal, check, onProgress, onConversationMode,
      { confirmation, confirmationToken, onConfirmation });
  }, pending);
}
export async function probe(options) {
  return withApp(context(options),async()=>{
    const client=await connect();
    const timer=setTimeout(()=>close(client),18000);
    try {
      const account=await identity(client);
      const {version}=await inspectCompatibility(client);
      const models=await accountModelsFromClient(client);
      await assertAccount(client,account);
      if(!models.length) throw new Error('豆包没有返回可用模型。');
      return {account,version,models};
    } finally {clearTimeout(timer);close(client);}
  });
}

// No caller-supplied conversation ID, native project, workspace, or connector is accepted.
// Each request gets a fresh cloud conversation. Only its own receipt can be cancelled.
export async function run(options, signal, onReceipt=()=>{}) {
  return runConversation(options, signal, onReceipt, null);
}

// Canvas owns the account/scope mapping. This separate entry never changes the
// BOT provider's fresh-conversation contract and never selects a visible chat.
export async function runCanvas(options, signal, onReceipt=()=>{}) {
  const id=options.conversationId || null;
  if(id && !/^\d{1,40}$/.test(id)) throw new Error('豆包画布会话标识无效。');
  return runConversation(options, signal, onReceipt, id, true);
}

async function runConversation(options, signal, onReceipt, conversationId, trackSubmission=false) {
  return withApp(context(options),async()=>{
    signal.throwIfAborted();
    let client=await connect();
    let receipt={}, cancellation, completed=false, timedOut=false, hostCallbackFailed=false, unsafeReceipt=false;
    const cancel=()=>{
      if(completed||cancellation||!receipt.conversationId||!receipt.runId) return cancellation;
      cancellation=(async()=>{
        const control=await connect();
        const timer=setTimeout(()=>close(control),15000);
        try {
          await assertAccount(control,options.account);
          const stopped=await stopTurn(control,receipt.conversationId,{runId:receipt.runId,receipt,timeoutMs:10000});
          if(!stopped.stopped) throw new Error('豆包未确认停止本次任务，请在豆包内检查该测试/生成会话。');
        } finally {clearTimeout(timer);close(control);}
      })();
      // The caller still awaits and receives cancellation failure below.
      cancellation.catch(()=>{});
      return cancellation;
    };
    const aborted=()=>{void cancel();};
    signal.addEventListener('abort',aborted,{once:true});
    const timeoutMs=Math.min(300000,Math.max(1000,options.timeoutMs||120000));
    const deadline=Date.now()+timeoutMs;
    const timer=setTimeout(()=>{timedOut=true;void cancel();close(client);},timeoutMs);
    const checkpoint=next=>{
      // A rejected receipt must never become the target of stopTurn. Bind the
      // conversation before merging or exposing it to host persistence; run IDs
      // can legitimately change within this same conversation.
      const boundConversationId=conversationId||receipt.conversationId;
      if((boundConversationId&&next.conversationId!==undefined&&next.conversationId!==boundConversationId)
        ||(next.conversationId&&(!/^\d{1,40}$/.test(next.conversationId)||typeof next.conversationId!=='string'))) {
        unsafeReceipt=true;
        throw new Error('豆包返回了不匹配的会话回执，已停止并保留原会话状态。');
      }
      receipt={...receipt,...Object.fromEntries(Object.entries(next).filter(([,value])=>value!==undefined))};
      try { onReceipt({conversationId:receipt.conversationId,runId:receipt.runId,
        ...(receipt.localMessageId ? {localMessageId:receipt.localMessageId} : {}),...(next.phase ? {phase:next.phase} : {})}); }
      catch(error) { hostCallbackFailed=true; throw error; }
      // An acknowledged canvas run belongs to the user until it finishes or they stop it.
      if(trackSubmission&&receipt.conversationId&&receipt.runId) clearTimeout(timer);
      if(signal.aborted||timedOut) void cancel();
    };
    const reconcile=async()=>{
      if(!trackSubmission||hostCallbackFailed||unsafeReceipt||signal.aborted||timedOut||!receipt.conversationId||!receipt.localMessageId) return null;
      let control;
      try {
        control=await connect();
        const lookupDeadline=Date.now()+5000, lookupTimer=setTimeout(()=>close(control),5000);
        try {
          await assertAccount(control,options.account);
          signal.throwIfAborted();
          const found=await readCanvasDispatchReply(control,{...receipt,prompt:options.prompt,deadline:lookupDeadline});
          await assertAccount(control,options.account);
          if(found) checkpoint(found.receipt);
          signal.throwIfAborted();
          if(timedOut||Date.now()>=lookupDeadline||receipt.handoffs?.length) return null;
          return found?.reply || null;
        } finally {clearTimeout(lookupTimer);}
      } catch {return null;}
      finally {if(control) close(control);}
    };
    try {
      await assertAccount(client,options.account);
      signal.throwIfAborted();
      await inspectCompatibility(client, signal);
      await assertAccount(client,options.account);
      signal.throwIfAborted();
      if(!options.model?.key||!Number.isFinite(options.model.ndt)) throw new Error('豆包模型参数不可用，请刷新模型列表。');
      const mode='chat';
      if(conversationId) {
        // The automatic Work key is not a Chat model selection. A successful
        // model change alone also doesn't prove the saved conversation mode.
        if(options.model.key!==AUTOMATIC_MODEL_PROTOCOL.key || options.model.ndt!==AUTOMATIC_MODEL_PROTOCOL.ndt)
          await switchConversationModel(client,conversationId,options.model.key,undefined,mode);
        signal.throwIfAborted();
        const body=await imRequest(client,'conversation/batch_get',1111,'batch_get_conv_info_uplink_body',{
          conversation_id:[conversationId],option:{recent_message_count_per_conv:0},ext:{},
        },10000);
        await assertAccount(client,options.account);
        const saved=body?.batch_get_conv_info_downlink_body?.conversation_info_list?.find(row=>row.conversation_id===conversationId);
        const savedMode=storedConversationMode(saved);
        if(savedMode==='work') throw new Error('豆包仍将这条会话标为工作模式，本条消息未发送。请在画布助手中新建对话，原记录已保留。');
        if(savedMode!=='chat') throw new Error('暂时无法确认豆包会话模式，本条消息未发送。请稍后重试或在画布助手中新建对话。');
      }
      signal.throwIfAborted();
      const sent=await sendChatCompletion(client,{conversationId,message:options.prompt,model:options.model,mode,
        timeoutMs:Math.min(20000,timeoutMs),waitForReply:false,onReceipt:checkpoint,
        ...(trackSubmission ? {onDispatch:dispatch=>{
          signal.throwIfAborted();
          if(timedOut) throw new Error('豆包提交前连接超时，未发送本条消息。');
          checkpoint({phase:'submitting',conversationId:conversationId||undefined,localMessageId:dispatch?.localMessageId});
        }} : {}),
        taskContext:{runtime:'cloud',projectId:'',projectContext:{},previousProjectId:'',previousAgentParam:{},deviceId:'',deviceName:''}});
      checkpoint(sent);
      if(conversationId && sent.conversationId!==conversationId) throw new Error('豆包返回了其他会话，已停止；原有画布记录已保留。');
      signal.throwIfAborted();
      const responseDeadline=trackSubmission&&receipt.runId ? Infinity : deadline;
      // A timed-out status read is inconclusive. Reconnect to observe the same
      // accepted run; never resubmit the user's prompt or resume its stream twice.
      let observeOnly=false;
      const observe=async read=>{
        for(;;) {
          signal.throwIfAborted();
          try { return await read(); }
          catch(error) {
            const cause=error.cause||error;
            if(responseDeadline!==Infinity || !(cause.code==='timeout'||cause.name==='TimeoutError'||/^TimeoutError:/.test(cause.message))) throw error;
            signal.throwIfAborted();
            close(client); client=await connect();
            await assertAccount(client,options.account);
            observeOnly=true;
          }
        }
      };
      const result=await observe(()=>waitTurn(client,receipt.conversationId,{receipt,runId:receipt.runId,deadline:responseDeadline,signal,onReceipt:checkpoint,observeOnly}));
      await assertAccount(client,options.account);
      signal.throwIfAborted();
      if(result.status!=='completed') throw new Error(`豆包任务状态为 ${result.status}，没有作为成功回复交给 BOT。`);
      if(result.tasks?.total||receipt.handoffs?.length||result.artifacts?.length) throw new Error('豆包使用了自身的任务执行能力；未作为 BOT 工具结果接受。');
      const snapshot=await observe(()=>readTurn(client,receipt.conversationId,{receipt,runId:receipt.runId,deadline:responseDeadline}));
      await assertAccount(client,options.account);
      signal.throwIfAborted();
      if(hasNativeActions(snapshot)) throw new Error('豆包使用了自身的任务执行能力（内联工具）；未作为 BOT 工具结果接受。');
      if(typeof result.reply?.text!=='string'||!result.reply.text.trim()) throw new Error('豆包未返回文本回复。');
      completed=true;
      return {text:result.reply.text,conversationId:result.conversationId,runId:result.runId};
    } catch(caught) {
      let error=caught;
      // A host persistence/ownership callback may throw. Keep the receipt for
      // cancellation even then, and do not skip the stop-confirmation path.
      if(error.receipt) { try { checkpoint(error.receipt); } catch(callbackError) { error=callbackError; } }
      const recovered=await reconcile();
      if(recovered && !signal.aborted && !timedOut) {completed=true;return recovered;}
      await cancel();
      // Host may clear its pending marker only after the server confirms stop.
      // Even if the original turn was stopped, an ownership mismatch is not a
      // safe acknowledgement: retain the native host's pending marker.
      if(cancellation&&!unsafeReceipt) error.doubaoStopped=true;
      throw error;
    } finally {
      clearTimeout(timer);signal.removeEventListener('abort',aborted);
      try {if(signal.aborted||timedOut) await cancel();} finally {close(client);}
    }
  });
}
export function closeConnections() { for(const client of connections) close(client); }
