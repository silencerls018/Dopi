import { setTimeout as sleep } from 'node:timers/promises';
import { AUTOMATIC_MODEL_PROTOCOL, evaluateWithWatchdog, runtimeParameters, sendChatCompletion } from './upstream/protocol.mjs';
import { messageBlocks, readTurn } from './upstream/turns.mjs';
import { uploadReferenceMedia, attachmentKey } from './mediaAttachments.mjs';
import { checkVideoReferences, videoReferenceLimits } from './videoReferences.mjs';

const skills = {
  image: { instruction: 4, skill: 3, prefix: '生成图片：', family: 'seedream-' },
  video: { instruction: 18, skill: 17, prefix: '生成视频：', family: 'seedance-' },
};

// Runs in the desktop renderer. The legacy skill pack omits newer models
// and durations. Read the same per-model controls as the composer instead.
async function desktopInfo(query, vid) {
  const post = async (path, payload) => {
    const res = await fetch('https://www.doubao.com/' + path + '?' + query, {
      method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(8000), body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('无法读取豆包媒体配置。');
    return (await res.json()).data;
  };
  if (vid) {
    const data = await post('samantha/video/get_play_info', { vid });
    return data?.play_infos?.[0]?.main || data?.play_infos?.[0]?.backup || data?.original_media_info?.main_url;
  }
  const route = 'alice/slot/action_bar_v3/';
  const request = { language_code: 'zh', bot_id: '7338286299411103781', page_scene: 'web_conversation', instruction_code_version: {} };
  const menu = await post(route + 'brief_list', request);
  const item_ids = menu?.entry_list?.filter(item => [4, 18].includes(item.instruction_type)).map(item => item.item_id);
  if (!item_ids?.length) return [];
  const detail = await post(route + 'get_item_conf', { ...request, item_ids });
  return Object.values(detail?.item_list || {}).map(item => item.instruction_conf);
}

async function mediaInfo(client, vid) {
  const { query } = await runtimeParameters(client);
  return evaluateWithWatchdog(client, `(${desktopInfo.toString()})(${JSON.stringify(query)}, ${JSON.stringify(vid)})`, 18000);
}

const available = row => row && !row.disabled && !row.subscribe_config?.need_upgrade;

export function mediaOptions(raw, kind) {
  const spec = skills[kind];
  const entry = raw?.find(item => item?.instruction_type === spec.instruction);
  const controls = (entry?.instruction_item_list || []).flatMap(row => parse(row.template)?.selector_list || [])
    .map(item => parse(item.template)).filter(Boolean);
  const menu = controls.find(row => row.key === (kind === 'image' ? 'model' : 'video-model'));
  if (menu?.id == null || !Array.isArray(menu.option_list)) return [];
  const configs = controls.find(row => String(row.collaborated_dropdown_box_id) === String(menu.id))?.configs;
  const rows = [];
  for (const item of menu.option_list) {
    if (!item || item.disabled || typeof item.display_text !== 'string' || !item.option_key) continue;
    const name = item.display_text.trim();
    const id = name.toLowerCase().replace(/\s+/g, '-');
    if (!id.startsWith(spec.family) || !/^[a-z0-9.-]{1,80}$/.test(id)) continue;
    const config = configs?.[item.id];
    if (!Array.isArray(config?.selectors) || config.id !== item.option_key) continue;
    const options = config.selectors.map(row => parse(row.template)).filter(Boolean);
    const values = key => options.find(row => row.key === key)?.option_list?.filter(available).map(opt => opt.option_key) || [];
    const ratios = values(kind === 'image' ? 'image_creation_ratio' : 'video-ratio');
    if (!ratios.length) continue;
    const row = { id, name, model: item.option_key, ratios, locked: Boolean(item.subscribe_config?.need_upgrade) };
    if (kind === 'image') {
      rows.push({ ...row, backgrounds: values('transparent_mode') });
      continue;
    }
    const duration = options.find(option => option.key === 'video-duration');
    if (!(duration?.step_length > 0)) continue;
    const durations = Array.from({ length: 27 }, (_, i) => i + 4).filter(n => n >= duration.lower_bound &&
      n <= duration.upper_bound && (n - duration.lower_bound) % duration.step_length === 0 &&
      !(duration.subscribe_config?.need_upgrade && n >= duration.tag_starting_duration));
    if (durations.length) rows.push({ ...row, durations, ...videoReferenceLimits(id, item, options) });
  }
  // Never route two distinct native options through the same canvas identifier.
  return rows.filter(row => rows.filter(other => other.id === row.id).length === 1);
}
export async function readMediaOptions(client) {
  const raw = await mediaInfo(client).catch(() => null);
  if (!Array.isArray(raw)) throw new Error('无法读取豆包生成选项，请重新验证桌面端连接。');
  return { image: mediaOptions(raw, 'image'), video: mediaOptions(raw, 'video') };
}

// The desktop can follow a textual framing instruction over its own ratio field.
// Adjust only clear output directives in the submitted copy. A vertical line,
// a portrait subject, dialogue and times like 9:16 are still scene content.
function framedImagePrompt(prompt, ratio) {
  if (ratio === 'auto') return prompt;
  const [width, height] = ratio.split(':').map(Number);
  const [en, zh, shape] = width > height ? ['horizontal', '横版', '宽大于高']
    : width < height ? ['vertical', '竖版', '高大于宽'] : ['square', '方形', '宽高相等'];
  const framing = /^(\s*(?:(?:create|generate|draw)\s+)?(?:a\s+)?)(?:vertical|horizontal)\b(?:[ \t]+\d{1,2}[:：]\d{1,2})?[ \t]+/i;
  const medium = /^(?:(?!(?:of|on|in|with|behind|and|at|for|as)\b)[\w-]+[ \t]+){0,5}(?:film still|photo(?:graph)?|image|illustration|composition|shot|format|artwork)\b/i;
  const framed = prompt
    .replace(framing, (match, prefix) => medium.test(prompt.slice(match.length)) ? prefix + en + ' ' : match)
    .replace(/^(\s*(?:请)?(?:生成|画|绘制)?(?:一张|一幅)?)(?:\d{1,2}[:：]\d{1,2}\s*)?[横竖][屏版幅向](?:\s*\d{1,2}[:：]\d{1,2})?\s*(?=构图|画幅|图片|照片|插画|海报|画面|[，。,]|$)/u,
      (_, prefix) => prefix + zh)
    .replace(/^(\s*(?:画幅(?:比例)?|画面比例|宽高比|aspect[ _-]?ratio)[ \t]*[:：=]?[ \t]*)\d{1,2}[ \t]*[:：][ \t]*\d{1,2}(?!\d)(?:[ \t]*[横竖][屏版幅])?/i,
      (_, prefix) => prefix + ratio)
    .replace(/(^|\s)--(?:ar|aspect)\s+\d{1,2}[:：]\d{1,2}(?=\s*$)/i, (_, space) => space + '--ar ' + ratio);
  return framed + '\n\n本次输出图片的宽高比固定为 ' + ratio + '，采用' + zh + '构图（' + shape +
    '）。如描述、参考图或历史对话中的画幅与此不同，请以本次设置为准。';
}

export function mediaRequest(input, choices) {
  const { kind, model, parameters, prompt, referenceImages, referenceVideos, referenceAudios } = input;
  const spec = skills[kind];
  if (!spec || !model || !prompt?.trim()) throw new Error('请选择豆包生成模型并输入文字描述。');
  const selected = choices?.find(row => row.id === model);
  if (!selected?.model || selected.locked) throw new Error('当前豆包账号无法使用所选模型，请重新验证连接并选择可用型号。');
  if ([referenceImages, referenceVideos, referenceAudios].some(list => list !== undefined && !Array.isArray(list)))
    throw new Error('豆包参考素材格式无效。');
  if (kind === 'video') checkVideoReferences(selected, input);
  else if (referenceVideos?.length || referenceAudios?.length) throw new Error('豆包图片生成只接受参考图片。');
  const ratio = parameters.aspect_ratio || 'auto';
  if (!selected.ratios.includes(ratio))
    throw new Error('豆包当前不支持所选比例，请重新选择。');
  const content = kind === 'image' ? framedImagePrompt(prompt, ratio) : prompt;
  const params = { model: selected.model, ratio,
    input_box_content: { user_input_content: content, reply_message_format: spec.prefix + '%s' } };
  if (kind === 'image') {
    if (selected.backgrounds.length) {
      if (!['keep', 'transparent'].includes(parameters.background) ||
          !selected.backgrounds.includes(parameters.background === 'transparent' ? 'enable' : 'disable'))
        throw new Error('豆包图片背景选项无效。');
      params.transparent = String(parameters.background === 'transparent');
    } else if (parameters.background != null) {
      throw new Error('豆包图片背景选项无效。');
    }
  } else {
    if (!selected.durations.includes(parameters.duration))
      throw new Error('豆包当前不支持所选视频时长，请重新选择。');
    params.duration = parameters.duration;
  }
  // Image generation uses a nested operation (1 = generate). Video accepts
  // the model and clip parameters directly in the skill's ability_param.
  const ability = { ability_type: spec.skill, ability_param: JSON.stringify(kind === 'image'
    ? { ability_type: 1, ability_param: params } : params) };
  return { message: spec.prefix + content, modelName: selected.name, mediaAbility: ability };
}

function parse(value) {
  try { return typeof value === 'string' ? JSON.parse(value) : value; } catch { return null; }
}

export function mediaResult(snapshot, receipt, kind, request) {
  const { root, messages, result } = snapshot;
  if (result.conversationId !== receipt.conversationId || String(root.message_id) !== receipt.runId ||
      (root.local_message_id && root.local_message_id !== receipt.localMessageId))
    throw new Error('豆包会话与本次提交不一致，已停止读取。');
  const stored = parse(root.ext?.chat_ability);
  let requestedRatio;
  if (stored) {
    const expected = request.mediaAbility;
    const params = parse(stored.ability_param), sent = parse(expected.ability_param);
    const actual = kind === 'image' ? params?.ability_param : params;
    const wanted = kind === 'image' ? sent.ability_param : sent;
    requestedRatio = wanted.ratio;
    if (stored.ability_type !== expected.ability_type || ['model', 'ratio', 'duration', 'transparent']
      .some(key => wanted[key] != null && actual?.[key] !== wanted[key]))
      throw new Error('豆包会话中的模型或参数与本次选择不一致，请检查原任务。');
  }
  if (['failed', 'cancelled', 'waiting_input'].includes(result.status))
    throw new Error('豆包生成失败、已停止或需要确认，请在豆包中检查本次任务。');

  // Never pick a markdown URL, search result, quoted attachment or cover.
  const replies = messages.filter(m => m.user_type === 2 && !m.status
    && String(m.bot_reply_message_id || m.ext?.chat_id) === receipt.runId);
  let actualModel;
  const creations = replies.flatMap(m => {
    const entries = messageBlocks(m).flatMap(({ content }) => [
      ...(content?.creation_block?.creations || []),
      ...(content?.rich_media_layout_block?.media || []).map(row => row.creation).filter(Boolean),
    ]);
    const names = parse(m.ext?.commerce_model_data_v1)?.model_names;
    if (entries.length && Array.isArray(names) && names.length && !names.includes(request.modelName)) {
      // Desktop image edits can be routed to a different Seedream version.
      // Retain the paid result only for this exact reference-bound request,
      // and report the billed model separately from the user's selection.
      if (kind !== 'image' || !request.attachmentKeys?.length || names.length !== 1 ||
          !/^Seedream \d+(?:\.\d+)?(?: [A-Za-z0-9]+){0,3}$/.test(names[0]) ||
          (actualModel && actualModel !== names[0]))
        throw new Error('豆包实际生成模型与所选模型不一致，请在客户端检查本次任务。');
      actualModel = names[0];
    }
    return entries;
  });
  const items = creations.filter(item => item.type === (kind === 'image' ? 1 : 2)).map(item => item[kind]).filter(Boolean);
  if (items.length && !stored) throw new Error('豆包未返回可核对的生成参数，请查看本次会话。');
  if (items.length && request.attachmentKeys?.length) {
    const received = messageBlocks(root).flatMap(block => block.content?.attachment_block?.attachments || []);
    if (received.length !== request.attachmentKeys.length || received.some((file, i) => attachmentKey(file) !== request.attachmentKeys[i]))
      throw new Error('豆包会话中的' + (kind === 'image' ? '参考图' : '参考素材') + '与本次提交不一致，请在客户端查看原任务，避免重复提交。');
  }
  if (kind === 'image') {
    // Doubao can supply a full-resolution source and a separate, branded
    // display copy. Only use URLs from the same verified creation.
    const [w, h] = String(requestedRatio).split(':').map(Number);
    let first;
    for (const image of items) {
      if (image.status !== 2) continue;
      const raw = image.image_ori_raw?.url, display = image.image_ori?.url;
      const url = typeof raw === 'string' && raw.trim() ? raw : display;
      if (typeof url !== 'string' || !url.trim()) continue;
      const fallback = typeof display === 'string' && display && display !== url ? { fallbackUrl: display } : {};
      const candidate = { url, ...fallback, ...(actualModel ? { actualModel } : {}) };
      // Prefer the first completed match within this reply. Keep the original
      // if none match so the host can inspect and report its decoded dimensions.
      const source = url === raw && image.image_ori_raw.width && image.image_ori_raw.height ? image.image_ori_raw : image.image_ori;
      if (!w || !h || Math.abs(source?.width / source?.height / (w / h) - 1) <= 0.02) return candidate;
      first ??= candidate;
    }
    if (first) return first;
  } else {
    const video = items.find(item => item.status === 3 && item.vid);
    if (video) return { vid: video.vid };
  }
  if (items.length && items.every(item => item.status === 4 || (kind === 'image' && item.status === 3)))
    throw new Error('豆包未能生成媒体，请在客户端查看原因。');
  return null;
}

// The host supplies only a previously verified media turn for this project
// and account. Never borrow whichever conversation happens to be open.
async function projectConversation(client, previous) {
  if (!previous) return null;
  const { conversationId, runId, localMessageId } = previous;
  if (!/^\d{1,40}$/.test(conversationId) || !/^\d{1,40}$/.test(runId) || !localMessageId)
    throw new Error('豆包项目对话标识无效。');
  let snapshot;
  try {
    snapshot = await readTurn(client, conversationId, { runId, deadline: Date.now() + 10000 });
  } catch (error) {
    // The chat was deleted or the previous turn is no longer in its recent history.
    if (error?.code === 'turn_unavailable') return null;
    throw new Error('无法核对豆包项目对话，未提交生成。请检查桌面端连接。', { cause: error });
  }
  const { root, conversation } = snapshot;
  if ((conversation.status != null && conversation.status !== 1) || root.status || !root.ext?.chat_ability ||
      (root.local_message_id && root.local_message_id !== localMessageId)) return null;
  // If the user has continued this chat by hand, leave that history alone.
  const index = m => BigInt(m.index_in_conv || m.message_id || 0);
  const newer = conversation.messages.some(m => m.user_type === 1 && !m.status && index(m) > index(root));
  return newer ? null : conversationId;
}

export async function generateMedia(client, options, signal, check, onSubmitted) {
  const { kind } = options;
  const list = await readMediaOptions(client);
  const request = mediaRequest(options, list[kind]);
  await check();
  const conversationId = await projectConversation(client, options.previousTurn);
  await check();
  const attachmentBlocks = await uploadReferenceMedia(client, options, signal, check);
  request.attachmentKeys = attachmentBlocks.flatMap(block => block.content.attachment_block.attachments.map(attachmentKey));
  const count = (options.referenceImages?.length || 0) + (options.referenceVideos?.length || 0) + (options.referenceAudios?.length || 0);
  if (request.attachmentKeys.length !== count || request.attachmentKeys.some(key => !key))
    throw new Error('豆包参考素材未全部上传，未提交生成。');
  await check();
  signal.throwIfAborted();
  let receipt;
  try {
    receipt = await sendChatCompletion(client, {
      conversationId, mode: 'chat', message: request.message, model: AUTOMATIC_MODEL_PROTOCOL, attachmentBlocks,
      timeoutMs: 20000, waitForReply: false, onDispatch: () => signal.throwIfAborted(),
      taskContext: { runtime: 'cloud', previousAgentParam: { runtime_type: 1 }, mediaAbility: request.mediaAbility },
    });
    if (!/^\d{1,40}$/.test(receipt.conversationId) || !/^\d{1,40}$/.test(receipt.runId) || !receipt.localMessageId ||
        (conversationId && (receipt.conversationId !== conversationId || receipt.runId === options.previousTurn.runId)))
      throw new Error('missing receipt');
  } catch {
    signal.throwIfAborted();
    throw new Error('豆包提交结果尚未确认，请在豆包检查是否已生成，避免重复消耗额度。');
  }
  onSubmitted?.(receipt.conversationId);
  const result = await collectMedia(client, receipt, kind, request, signal, check);
  return { ...result, turn: { conversationId: receipt.conversationId, runId: receipt.runId, localMessageId: receipt.localMessageId } };
}

export async function collectMedia(client, receipt, kind, request, signal, check) {
  // A chat reply can precede the completed creation, especially for video.
  // Observe only the accepted question, with no second dispatch on any error.
  const deadline = Date.now() + (kind === 'image' ? 10 : 60) * 60_000;
  let emptySince = 0, readFailures = 0;
  while (Date.now() < deadline) {
    await check();
    let snapshot;
    try {
      snapshot = await readTurn(client, receipt.conversationId, { runId: receipt.runId, deadline });
      readFailures = 0;
    } catch (error) {
      signal.throwIfAborted();
      // A new conversation may take a few reads to appear in the client's history.
      if (++readFailures > 3) throw new Error('豆包已受理，但未能读取任务进度。请在豆包检查本次会话，避免重复提交。', { cause: error });
    }
    if (snapshot) {
      await check();
      const result = mediaResult(snapshot, receipt, kind, request);
      if (result) {
        const url = result.url || await mediaInfo(client, result.vid).catch(() => null);
        await check();
        if (!url) throw new Error('豆包视频已生成，但无法读取播放地址。请在豆包查看，避免重复提交。');
        return { url, conversationId: receipt.conversationId, ...(result.fallbackUrl ? { fallbackUrl: result.fallbackUrl } : {}),
          ...(result.actualModel ? { actualModel: result.actualModel } : {}) };
      }
      if (snapshot.result.status === 'completed' && !snapshot.messages.some(m =>
        parse(m.ext?.ai_creation_tool_list)?.some?.(item => item.file_type === kind) ||
        messageBlocks(m).some(b => b.content?.creation_block || b.content?.creation_loading_block ||
          b.content?.rich_media_layout_block?.media?.some(row => row.creation)))) {
        emptySince ||= Date.now();
        if (Date.now() - emptySince > 30000) throw new Error('豆包已回复但未返回生成文件，请检查豆包中的额度或确认提示。');
      } else emptySince = 0;
    }
    await sleep(kind === 'image' ? 2500 : 6000, undefined, { signal });
  }
  throw new Error('豆包生成等待超时，请到客户端查看本次会话，避免重复消耗额度。');
}
