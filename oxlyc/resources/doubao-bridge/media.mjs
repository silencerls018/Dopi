import { setTimeout as sleep } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { AUTOMATIC_MODEL_PROTOCOL, evaluateWithWatchdog, runtimeParameters, sendChatCompletion } from './upstream/protocol.mjs';
import { messageBlocks, messageText, readTurn } from './upstream/turns.mjs';
import { confirmedTurn, parameterReview, sendVideoConfirmation } from './videoConfirmation.mjs';
import { uploadReferenceMedia, attachmentKey } from './mediaAttachments.mjs';
import { checkVideoReferences, videoReferenceLimits } from './videoReferences.mjs';
import { storedConversationMode } from './conversation-mode.mjs';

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
  if (!Array.isArray(menu?.entry_list)) throw new Error('豆包菜单读取不完整。');
  const entries = menu.entry_list.filter(item => [4, 18].includes(item.instruction_type));
  const item_ids = entries.map(item => item.item_id);
  if (!item_ids.length) return [];
  const detail = await post(route + 'get_item_conf', { ...request, item_ids });
  const items = Object.values(detail?.item_list || {}).map(item => item.instruction_conf);
  if (entries.some(entry => !items.some(row => row?.instruction_type === entry.instruction_type &&
      Array.isArray(row.instruction_item_list)))) throw new Error('豆包未返回完整的模型菜单。');
  return items;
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
  if (!entry) return [];
  if (menu?.id == null || !Array.isArray(menu.option_list)) throw new Error('豆包没有返回完整的型号选项。');
  const configs = controls.find(row => String(row.collaborated_dropdown_box_id) === String(menu.id))?.configs;
  if (menu.option_list.length && !configs) throw new Error('豆包没有返回型号参数。');
  const rows = [];
  for (const item of menu.option_list) {
    if (!item || item.disabled || typeof item.display_text !== 'string' ||
        typeof item.option_key !== 'string' || !item.option_key.trim()) continue;
    // Never assume a suffix from a display label. An upgrade-only option can
    // share the same family name, so include it in the uniqueness check.
    if (menu.option_list.some(other => other !== item && other?.option_key === item.option_key)) continue;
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
      // A missing preset can be requested, but an explicit account restriction still applies.
      const restricted = options.find(option => option.key === 'image_creation_ratio').option_list
        .filter(option => option && !available(option)).map(option => option.option_key);
      if (restricted.length) row.restrictedRatios = restricted;
      rows.push({ ...row, backgrounds: values('transparent_mode') });
      continue;
    }
    const duration = options.find(option => option.key === 'video-duration');
    if (duration?.disabled || !(duration?.step_length > 0)) continue;
    const upgradeAt = Number(duration.tag_starting_duration);
    if (duration.subscribe_config?.need_upgrade && (!Number.isFinite(upgradeAt) || upgradeAt <= 0)) continue;
    const durations = Array.from({ length: 27 }, (_, i) => i + 4).filter(n => n >= duration.lower_bound &&
      n <= duration.upper_bound && (n - duration.lower_bound) % duration.step_length === 0 &&
      !(duration.subscribe_config?.need_upgrade && n >= upgradeAt));
    const resolution = options.find(option => option.key === 'video-resolution');
    const resolutions = resolution && available(resolution)
      ? [...new Set(values('video-resolution').filter(value => typeof value === 'string' && /^(?:\d{3,4}p|[1-8]k)$/i.test(value)))]
      : [];
    if (durations.length) rows.push({ ...row, durations, ...(resolution ? { resolutions } : {}), ...videoReferenceLimits(id, item, options) });
  }
  // Never route two distinct native options through the same canvas identifier.
  return rows.filter(row => rows.filter(other => other.id === row.id).length === 1);
}
export async function readMediaOptions(client) {
  try {
    const raw = await mediaInfo(client);
    if (!Array.isArray(raw)) throw new Error('豆包菜单读取不完整。');
    return { image: mediaOptions(raw, 'image'), video: mediaOptions(raw, 'video') };
  } catch (cause) {
    throw Object.assign(new Error('暂时无法读取豆包生成选项，请稍后刷新。', { cause }),
      { code: 'DOUBAO_MENU_UNAVAILABLE' });
  }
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

// Document the ordered attachments outside the prompt. Never rewrite the
// user's wording or bind unmatched tokens to a previous turn's uploads.
function referenceMapping({ prompt, referenceImages = [], referenceVideos = [], referenceAudios = [] }) {
  const media = {
    image: [referenceImages.length, '张参考图'],
    video: [referenceVideos.length, '段参考视频'],
    audio: [referenceAudios.length, '段参考音频'],
  };
  const bindings = new Map();
  for (const [token, kind, number] of prompt.matchAll(/(?<![\w.@])@(image|video|audio)([1-9]\d*)(?![\w])/gi)) {
    const [count, unit] = media[kind.toLowerCase()];
    if (Number(number) <= count) bindings.set(token, token + ' 指第 ' + number + ' ' + unit);
  }
  return bindings.size ? [...bindings.values()].join('，') + '。' : '';
}

function imagePrompt(input, ratio) {
  const count = input.referenceImages?.length || 0;
  const description = framedImagePrompt(input.prompt, ratio);
  const independent = '请忽略历史对话中的图片、生成结果和描述。';
  if (!count) return description + '\n\n' + independent;
  const scope = count === 1
    ? '请仅以本次上传的 1 张图片为底图。若要求“其他不变”，请保留这张图中未指定修改的内容，包括构图、视角和背景。'
    : '请仅使用本次上传的 ' + count + ' 张图片，按本次上传顺序编号，按以下要求使用各图。';
  return scope + independent + referenceMapping(input) + '\n\n本次要求：\n' + description;
}

function videoPrompt(input, name, ratio, resolution) {
  const { prompt, parameters, referenceImages = [], referenceVideos = [], referenceAudios = [] } = input;
  const framing = ratio === 'auto' ? '自动选择画幅' : '画幅比例为 ' + ratio;
  const quality = resolution || parameters.preferred_resolution;
  const resolutionText = quality ? '分辨率为 ' + quality : '分辨率为默认';
  const uploads = [referenceImages.length && referenceImages.length + ' 张图片',
    referenceVideos.length && referenceVideos.length + ' 段视频',
    referenceAudios.length && referenceAudios.length + ' 段音频'].filter(Boolean);
  const mode = referenceImages.length ? '图生视频' : uploads.length ? '参考素材生成视频' : '文生视频';
  const scope = uploads.length ? '请仅参考本次上传的 ' + uploads.join('、') + '。' : '请勿使用历史素材。';
  const mapping = referenceMapping(input);
  // The canvas submits one independent task per requested output.
  return `请使用 ${name} 生成 1 个 ${parameters.duration} 秒的视频。生成方式为${mode}，${framing}，${resolutionText}。\n` +
    `${scope}${mapping}\n\n我的提示词原文：\n${prompt}\n\n请严格按照我的提示词原文生成视频，不要改写、润色、扩写或删减我的提示词。`;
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
  // The standalone bridge runs without the app bundle. Match REQUESTED_IMAGE_RATIOS.
  const requestedRatio = kind === 'image' && (ratio === '1:2' || ratio === '9:21');
  if (selected.restrictedRatios?.includes(ratio) || (!requestedRatio && !selected.ratios.includes(ratio)))
    throw new Error('豆包当前不支持所选比例，请重新选择。');
  const params = { model: selected.model, ratio };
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
    if (parameters.resolution != null) {
      if (!selected.resolutions?.includes(parameters.resolution))
        throw new Error('豆包当前不支持所选视频分辨率，请重新选择。');
      params.resolution = parameters.resolution;
    }
    if (parameters.preferred_resolution != null &&
        (selected.resolutions != null || !['480p', '720p', '1080p'].includes(parameters.preferred_resolution)))
      throw new Error('豆包的分辨率选项已变化，请重新选择。');
  }
  const content = kind === 'image' ? imagePrompt(input, ratio) : videoPrompt(input, selected.name, ratio, params.resolution);
  params.input_box_content = { user_input_content: content, reply_message_format: spec.prefix + '%s' };
  // Image generation uses a nested operation (1 = generate). Video accepts
  // the model and clip parameters directly in the skill's ability_param.
  const ability = { ability_type: spec.skill, ability_param: JSON.stringify(kind === 'image'
    ? { ability_type: 1, ability_param: params } : params) };
  return { message: spec.prefix + content, modelName: selected.name, mediaAbility: ability };
}

function parse(value) {
  try { return typeof value === 'string' ? JSON.parse(value) : value; } catch { return null; }
}

const controlKeys = ['model', 'ratio', 'duration', 'resolution', 'transparent'];
const digest = keys => createHash('sha256').update(JSON.stringify(keys)).digest('hex');

// Resume only the accepted request, even after a restart or a project chat
// change. Never persist the chat text, attachment URIs or download links.
function verificationFor(request, kind) {
  const params = parse(request.mediaAbility.ability_param);
  const controls = kind === 'image' ? params.ability_param : params;
  return {
    modelName: request.modelName,
    controls: Object.fromEntries(controlKeys.filter(key => controls[key] != null).map(key => [key, controls[key]])),
    attachmentDigest: digest(request.attachmentKeys || []),
  };
}

// Classify only the bound assistant reply. The node never receives arbitrary
// text or links. A request for input can pause observation, not fail a job.
function replyHint(reply) {
  const detail = parse(reply?.ext?.error_details);
  const text = [detail?.message, detail?.error_msg, reply && messageText(reply)].filter(v => typeof v === 'string').join(' ');
  if (/(?:额度|次数|积分|点数|余额)(?:已|暂时|已经|可用|剩余|今日|使用|均|全部|都|消耗|[：: ]){0,5}(?:不足|用完|用尽|耗尽|达[到至]?上限)|(?:quota|credit)[_ ](?:insufficient|exhausted|exceeded)/i.test(text))
    return 'quota';
  if (/未通过(?:内容|安全)?审核|审核不通过|不符合(?:内容|平台|社区)(?:安全)?(?:规范|要求|规定)|违反社区规范/.test(text))
    return 'review';
  const plain = text.replace(/[\s*#]/gu, '');
  if (/(?:暂时)?无法(?:为你|为您)?生成|不能为(?:你|您)生成/u.test(plain)) return 'attention';
  if (/无需确认|不需要确认|已确认|已经确认|正在生成|已开始生成|已提交生成|生成中/u.test(plain)) return;
  if (/(?:请|需要)(?:您|你|先|点击|前往豆包){0,3}确认(?:一下)?(?:以下|上述|这些|生成|视频|图片|的){0,4}(?:参数|设置|是否生成|开始生成)|(?:视频|图片|图像)生成参数确认|确认(?:参数|设置)?后(?:我|才|将|再|就|即可|为你|为您|开始){0,6}生成/u.test(plain))
    return 'confirmation';
}

function needsInput(result, replies) {
  if (result.status === 'waiting_input') return 'confirmation';
  if (result.status !== 'completed') return;
  const latest = result.reply?.messageId;
  const reply = latest == null ? replies.at(-1) : replies.find(m => String(m.message_id) === String(latest));
  const hint = replyHint(reply);
  if (hint) return hint === 'confirmation' ? 'confirmation' : 'attention';
}

function failureMessage(reply) {
  const reason = replyHint(reply);
  if (reason === 'quota') return '豆包生成失败，回复提示可用额度不足。请在豆包中查看额度。';
  if (reason === 'review') return '豆包生成失败，回复提示内容未通过审核。请在豆包中查看具体要求。';
  return '豆包已报告生成失败，请在豆包中查看本次任务。';
}

function terminalMediaError(message) {
  return Object.assign(new Error(message), { code: 'DOUBAO_MEDIA_STOPPED' });
}

function originalMediaProof({ root, result }, receipt, kind, request) {
  if (result.conversationId !== receipt.conversationId || String(root.message_id) !== receipt.runId ||
      (root.local_message_id && root.local_message_id !== receipt.localMessageId))
    throw new Error('豆包会话与本次提交不一致，已停止读取。');
  const proof = request.mediaAbility ? verificationFor(request, kind) : request;
  const stored = parse(root.ext?.chat_ability);
  const wanted = proof.controls;
  if (stored) {
    const params = parse(stored.ability_param);
    const actual = kind === 'image' ? params?.ability_param : params;
    if (stored.ability_type !== skills[kind].skill || controlKeys
      .some(key => wanted[key] != null && actual?.[key] !== wanted[key]))
      throw new Error('豆包会话中的模型或参数与本次选择不一致，请检查原任务。');
  }
  return { proof, stored, root };
}

export function mediaResult(snapshot, receipt, kind, request, onProgress) {
  return creationResult(snapshot, receipt.runId, kind, originalMediaProof(snapshot, receipt, kind, request), onProgress);
}

function creationEntries(message) {
  return messageBlocks(message).flatMap(({ content }) => [
    ...(content?.creation_block?.creations || []),
    ...(content?.rich_media_layout_block?.media || []).map(row => row.creation).filter(Boolean),
  ]);
}

const receivedAttachments = root => messageBlocks(root).flatMap(block => block.content?.attachment_block?.attachments || []);

// The user message and the image tool have separate reference lists. An
// accepted one-image message can still produce a two-image edit. An absent
// report is inconclusive. Only report a foreign URI, never persist the URI.
function usedOtherImages(image, received) {
  const params = parse(image?.gen_params);
  const sources = Array.isArray(params?.img_uris) ? params.img_uris : [];
  return [params?.img_uri, ...sources].some(uri => typeof uri === 'string' && uri.trim() &&
    !received.some(file => file.image?.uri === uri));
}

// A text confirmation has no media controls of its own. Always validate the
// original upload and selected model, even when the creation is on the reply.
function creationResult({ messages, result }, runId, kind, { proof, stored, root }, onProgress) {
  const requestedRatio = proof.controls.ratio;
  // Never pick a markdown URL, search result, quoted attachment or cover.
  const replies = messages.filter(m => m.user_type === 2 && !m.status
    && String(m.bot_reply_message_id || m.ext?.chat_id) === runId);
  if (result.status === 'cancelled') throw terminalMediaError('豆包已停止本次生成。');
  if (result.status === 'failed') throw terminalMediaError(failureMessage(replies.at(-1)));
  const hasAttachments = proof.attachmentDigest !== digest([]);
  let actualModel;
  const videoReports = new Map();
  const creations = replies.flatMap(m => {
    const entries = creationEntries(m);
    const names = parse(m.ext?.commerce_model_data_v1)?.model_names;
    if (!entries.length || !Array.isArray(names) || !names.length) return entries;
    if (kind === 'video') {
      const videos = entries.filter(entry => entry.type === 2 && entry.video);
      if (!videos.length) return entries;
      const models = [...new Set(names)];
      // Keep a paid clip even if the service routed this exact request to
      // another Seedance version. Never attribute a sibling reply's receipt.
      if (models.length !== 1 || typeof models[0] !== 'string' || !/^Seedance[ -][a-z0-9. -]{1,72}$/i.test(models[0]))
        throw new Error('无法确认豆包回报的视频型号，请查看豆包原任务，避免重复消耗额度。');
      for (const entry of videos) videoReports.set(entry.video, models[0]);
    } else if (!names.includes(proof.modelName)) {
      // Desktop image edits can be routed to a different Seedream version.
      // Retain the paid result only for this exact reference-bound request,
      // and report the billed model separately from the user's selection.
      if (kind !== 'image' || !hasAttachments || names.length !== 1 ||
          !/^Seedream \d+(?:\.\d+)?(?: [A-Za-z0-9]+){0,3}$/.test(names[0]) ||
          (actualModel && actualModel !== names[0]))
        throw new Error('豆包实际生成模型与所选模型不一致，请在客户端检查本次任务。');
      actualModel = names[0];
    }
    return entries;
  });
  const items = creations.filter(item => item.type === (kind === 'image' ? 1 : 2)).map(item => item[kind]).filter(Boolean);
  // A placeholder can precede the original question's full metadata. Require
  // the proof before accepting any file, not before displaying progress.
  const ready = items.some(item => kind === 'image' ? item.status === 2 : item.status === 3 && item.vid);
  if (ready && !stored) throw lookupPending('豆包暂未返回可核对的生成参数，请重新拉取原任务。');
  const received = receivedAttachments(root);
  if (ready && digest(received.map(attachmentKey)) !== proof.attachmentDigest)
    throw new Error('豆包会话中的' + (kind === 'image' ? '参考图' : '参考素材') + '与本次提交不一致，请在客户端查看原任务，避免重复提交。');
  if (kind === 'image') {
    // Doubao can supply a full-resolution source and a separate, branded
    // display copy. Only use URLs from the same verified creation.
    const [w, h] = String(requestedRatio).split(':').map(Number);
    let best, bestRank = Infinity;
    for (const image of items) {
      if (image.status !== 2) continue;
      const raw = image.image_ori_raw?.url, display = image.image_ori?.url;
      const url = typeof raw === 'string' && raw.trim() ? raw : display;
      if (typeof url !== 'string' || !url.trim()) continue;
      const fallback = typeof display === 'string' && display && display !== url ? { fallbackUrl: display } : {};
      const mismatch = usedOtherImages(image, received);
      // Prefer the requested references, then framing. Keep a paid result
      // with a warning if every candidate used an unrelated image.
      const source = url === raw && image.image_ori_raw.width && image.image_ori_raw.height ? image.image_ori_raw : image.image_ori;
      const framed = !w || !h || Math.abs(source?.width / source?.height / (w / h) - 1) <= 0.02;
      const rank = (mismatch ? 2 : 0) + (framed ? 0 : 1);
      if (rank >= bestRank) continue;
      best = { url, ...fallback, ...(actualModel ? { actualModel } : {}), ...(mismatch ? { referenceMismatch: true } : {}) };
      bestRank = rank;
      if (rank === 0) return best;
    }
    if (best) return best;
  } else {
    const video = items.find(item => item.status === 3 && item.vid);
    if (video) return { vid: video.vid, ...(videoReports.has(video) ? { actualModel: videoReports.get(video) } : {}) };
  }
  if (items.length && items.every(item => item.status === 4 || (kind === 'image' && item.status === 3)))
    throw terminalMediaError(failureMessage(replies.at(-1)));

  // is_finish belongs to the chat reply. The creation card can arrive minutes
  // later. Do not infer a failed or completed generation from text alone.
  const active = items.some(item => item.status === 1 || (kind === 'video' && item.status === 2)) ||
    replies.some(m => messageBlocks(m).some(b => b.content?.creation_loading_block) ||
      (parse(m.ext?.async_job)?.status === 1 && parse(m.ext?.ai_creation_tool_list)?.some?.(tool => tool?.file_type === kind)));
  const busy = active || result.tasks?.running || result.tasks?.unknown;
  onProgress?.(busy ? 'generating' : needsInput(result, replies) || 'accepted');
  return null;
}

function hasLaterQuestion({ conversation, root }) {
  const index = m => BigInt(m.index_in_conv || m.message_id || 0);
  return conversation.messages.some(m => m.user_type === 1 && !m.status && index(m) > index(root));
}

// A reply in the desktop app can start another turn. Its creation is not
// proof of a result for this receipt, and we should not ask for another reply.
function pauseReason(snapshot, kind, state) {
  if (kind !== 'video' || state !== 'confirmation') return state;
  if (hasLaterQuestion(snapshot)) return 'continued';
  // A native question or an approval may concern permissions, not generation.
  // Only suggest a reply for an explicit, finished video parameter recap.
  const { result } = snapshot;
  if (result.status === 'completed' && !result.pending?.length &&
      /视频生成参数确认|请(?:您|你)?先?确认(?:一下)?(?:以下|上述)?(?:视频)?(?:生成)?参数/u.test(
        (result.reply?.text || '').replace(/[\s*#]/gu, ''))) return 'parameters';
  return state;
}

// Recheck the accepted turn for this project and account. A failed request
// can lack skill metadata, but still have the exact local message ID.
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
  if (storedConversationMode(conversation) !== 'chat') return null;
  if ((conversation.status != null && conversation.status !== 1) || root.status ||
      (root.local_message_id ? root.local_message_id !== localMessageId : !root.ext?.chat_ability)) return null;
  // A subsequent queued node must not answer an unresolved confirmation.
  if (needsInput(snapshot.result, snapshot.messages.filter(m => !m.status)) === 'confirmation') return null;
  // Retire the binding after a confirmed crossover, even for identical
  // inputs. Leave the original chat and its paid creations untouched.
  const received = receivedAttachments(root);
  if (snapshot.messages.some(m => m.user_type === 2 && !m.status && String(m.bot_reply_message_id || m.ext?.chat_id) === runId &&
    creationEntries(m).some(entry => entry.type === 1 && usedOtherImages(entry.image, received)))) return null;
  // If the user has continued this chat by hand, leave that history alone.
  return hasLaterQuestion(snapshot) ? null : conversationId;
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
  const proof = verificationFor(request, kind);
  let dispatched, receipt;
  try {
    receipt = await sendChatCompletion(client, {
      conversationId, mode: 'chat', message: request.message, model: AUTOMATIC_MODEL_PROTOCOL, attachmentBlocks,
      timeoutMs: 20000, waitForReply: false,
      onDispatch: ({ localMessageId }) => {
        signal.throwIfAborted();
        // The native transport has not sent anything yet. Persist identifiers and hashes only.
        const turn = { conversationId: conversationId || '', localMessageId, runId: '' };
        const pendingProof = { ...proof, messageDigest: digest(request.message.trim()), previousRunId: options.previousTurn?.runId };
        options.onDispatch?.(turn, pendingProof);
        dispatched = { turn, proof: pendingProof };
      },
      taskContext: { runtime: 'cloud', previousAgentParam: { runtime_type: 1 }, mediaAbility: request.mediaAbility },
    });
  } catch (cause) {
    signal.throwIfAborted();
    if (!dispatched) throw new Error('豆包提交准备失败，未发送本次生成请求。请检查连接和本地存储。', { cause });
    receipt = await recoverMediaTurn(client, dispatched.turn, kind, dispatched.proof, signal, check);
  }
  if (!/^\d{1,40}$/.test(receipt.conversationId) || !/^\d{1,40}$/.test(receipt.runId) ||
      !dispatched || receipt.localMessageId !== dispatched.turn.localMessageId ||
      (conversationId && (receipt.conversationId !== conversationId || receipt.runId === options.previousTurn.runId)))
    throw lookupPending('豆包提交结果尚未确认，请在豆包检查是否已生成，避免重复消耗额度。');
  const turn = { conversationId: receipt.conversationId, runId: receipt.runId, localMessageId: receipt.localMessageId };
  try { onSubmitted?.(turn.conversationId, turn, proof); }
  catch (cause) {
    throw lookupPending('豆包已受理，暂时无法保存任务回执。请检查本地存储后重新拉取原任务。', cause);
  }
  const result = await collectMedia(client, turn, kind, proof, signal, check, options.onProgress, options.onConversationMode);
  return { ...result, turn };
}

function lookupPending(message, cause) {
  return Object.assign(new Error(message, { cause }), { code: 'DOUBAO_MEDIA_PENDING' });
}

// One read of the known project conversation. A new chat with no server ID
// cannot be attributed safely. Never scan conversations or use the latest reply.
export async function recoverMediaTurn(client, pending, kind, proof, signal, check, onRecovered) {
  const { conversationId, localMessageId } = pending;
  const unknown = '豆包提交结果尚未确认，请在豆包检查是否已生成，避免重复消耗额度。';
  signal.throwIfAborted();
  if (!/^\d{1,40}$/.test(conversationId) || !/^[a-f0-9-]{36}$/i.test(localMessageId) ||
      !/^[a-f0-9]{64}$/.test(proof.messageDigest)) throw lookupPending(unknown);
  try {
    await check();
    signal.throwIfAborted();
    const snapshot = await readTurn(client, conversationId, { localMessageId, deadline: Date.now() + 8000 });
    await check();
    signal.throwIfAborted();
    const { conversation, root } = snapshot;
    const turn = { conversationId, localMessageId, runId: String(root.message_id) };
    const attachments = messageBlocks(root).flatMap(block => block.content?.attachment_block?.attachments || []);
    if (root.status || (conversation.status != null && conversation.status !== 1) || storedConversationMode(conversation) !== 'chat' ||
        conversation.messages.filter(m => m.user_type === 1 && m.local_message_id === localMessageId).length !== 1 ||
        root.local_message_id !== localMessageId || !/^\d{1,40}$/.test(turn.runId) || turn.runId === proof.previousRunId ||
        digest(messageText(root)) !== proof.messageDigest || digest(attachments.map(attachmentKey)) !== proof.attachmentDigest ||
        !originalMediaProof(snapshot, turn, kind, proof).stored) throw new Error('Unverified media receipt');
    onRecovered?.(turn);
    return turn;
  } catch (cause) {
    signal.throwIfAborted();
    throw lookupPending(unknown, cause);
  }
}

export async function reviewVideoConfirmation(client, receipt, proof, signal, check) {
  signal.throwIfAborted();
  await check();
  const snapshot = await readTurn(client, receipt.conversationId, { runId: receipt.runId, deadline: Date.now() + 10000 });
  await check();
  signal.throwIfAborted();
  const source = originalMediaProof(snapshot, receipt, 'video', proof);
  let state;
  const result = creationResult(snapshot, receipt.runId, 'video', source, value => { state = value; });
  if (result || pauseReason(snapshot, 'video', state) !== 'parameters')
    throw lookupPending('原任务状态已变化，请先查询结果。');
  const { token, text } = parameterReview(snapshot, source, receipt);
  return { token, text };
}

export async function collectMedia(client, receipt, kind, request, signal, check, onProgress, onConversationMode, options = {}) {
  let confirmation = options.confirmation;
  let confirm = options.confirmationToken !== undefined;
  if ((confirm && confirmation) || ((confirm || confirmation) && kind !== 'video'))
    throw lookupPending('本次任务不可再次确认，请查询结果。');
  // A chat reply can precede the completed creation, especially for video.
  // Observe the original question and, if sent, only its recorded confirmation.
  const deadline = Date.now() + (kind === 'image' ? 10 : 60) * 60_000;
  let readFailures = 0, urlFailures = 0, missingConfirmation = 0;
  let pendingInput;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    let snapshot;
    try {
      await check();
      snapshot = await readTurn(client, receipt.conversationId, { runId: receipt.runId, deadline });
      await check();
      readFailures = 0;
    } catch (error) {
      signal.throwIfAborted();
      if (confirm) throw lookupPending('无法重新核对豆包原对话，未发送确认。请查询原任务。');
      snapshot = null;
      pendingInput = undefined;
      onProgress?.('checking');
      // A new conversation may take a few reads to appear in the client's history.
      if (++readFailures > 5) throw lookupPending('豆包已受理，暂时无法确认进度。请检查豆包连接和登录账号，再重新拉取原任务。', error);
    }
    if (snapshot) {
      // Never re-send or drop a paid result when the desktop reports a different mode.
      const mode = storedConversationMode(snapshot.conversation);
      if (mode !== 'unknown') onConversationMode?.(mode);
      let state, reason, result;
      let current = snapshot;
      try {
        const source = originalMediaProof(snapshot, receipt, kind, request);
        result = creationResult(snapshot, receipt.runId, kind, source, value => { state = value; });
        reason = pauseReason(snapshot, kind, state);
        if (confirm) {
          // A completed or active original wins the race with the button. A
          // changed or missing recap cannot carry this click to a later turn.
          confirm = false;
          if (!result && reason === 'parameters') {
            const review = parameterReview(snapshot, source, receipt);
            await check();
            signal.throwIfAborted();
            confirmation = await sendVideoConfirmation(client, receipt, review, options, signal);
            onProgress?.('accepted');
            continue;
          }
          if (!result && state === 'accepted')
            throw lookupPending('豆包原回复已变化，未发送确认。请查询原任务。');
        }
        if (!result && confirmation && state !== 'generating') {
          const followup = confirmedTurn(snapshot, source, receipt, confirmation, options.onConfirmation);
          if (followup) {
            confirmation = followup.record;
            missingConfirmation = 0;
            current = followup;
            result = creationResult(current, confirmation.runId, kind, source, value => { state = value; });
            reason = 'sent';
          } else {
            if (++missingConfirmation > 3) throw Object.assign(lookupPending('暂未查到确认消息，请稍后再查。'),
              { doubaoPauseReason: confirmation.runId ? 'sent' : 'uncertain' });
            state = 'checking';
          }
        }
      } catch (error) {
        signal.throwIfAborted();
        if (error?.code === 'DOUBAO_MEDIA_PENDING' || error?.code === 'DOUBAO_MEDIA_STOPPED') throw error;
        if (confirmation || options.confirmationToken !== undefined) {
          throw Object.assign(lookupPending('无法核对本次视频，请查看原任务。', error),
            { doubaoPauseReason: confirmation ? confirmation.runId ? 'sent' : 'uncertain' : undefined });
        }
        throw error;
      }
      if (!result) onProgress?.(reason === 'continued' || (confirmation && (state === 'confirmation' || state === 'attention'))
        ? 'checking' : state);
      // Text may precede a live creation card. Require two consecutive
      // observations of the same request for input before releasing the queue.
      if (state === 'confirmation' || state === 'attention') {
        const id = current.result.reply?.messageId ?? current.result.pending?.[0]?.messageId;
        if (pendingInput?.reason === reason && pendingInput.id === id) {
          throw Object.assign(lookupPending('请查看豆包原对话，本次查询没有返回生成结果。'),
            { doubaoPauseReason: reason });
        }
        pendingInput = { reason, id };
      } else pendingInput = undefined;
      if (result) {
        onProgress?.('retrieving');
        let url;
        try {
          url = result.url || await mediaInfo(client, result.vid);
          await check();
        } catch {
          signal.throwIfAborted();
          url = null;
        }
        if (url) return { url, conversationId: receipt.conversationId, ...(result.fallbackUrl ? { fallbackUrl: result.fallbackUrl } : {}),
          ...(result.referenceMismatch ? { referenceMismatch: true } : {}),
          ...(result.actualModel ? { actualModel: result.actualModel } : {}) };
        if (++urlFailures > 3) throw lookupPending('豆包已生成，暂时无法读取文件地址。请重新拉取原任务。');
      }
    }
    await sleep(kind === 'image' ? 2500 : 6000, undefined, { signal });
  }
  throw lookupPending('等待豆包结果超时，尚未确认生成结果。请检查豆包原对话或重新拉取，避免重复提交。');
}
