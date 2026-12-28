import { randomUUID } from 'node:crypto';
import vm from 'node:vm';
import { expect, test, vi } from 'vitest';
import { resolveApp, withApp } from '../resources/doubao-bridge/upstream/app.mjs';
import { generateMedia, recoverMediaTurn, mediaOptions, mediaRequest, mediaResult, readMediaOptions } from '../resources/doubao-bridge/media.mjs';

const image = { kind: 'image', model: 'seedream-5.5', parameters: { aspect_ratio: '9:21', background: 'transparent' }, prompt: '纸船 "$&" $$' };
const video = { kind: 'video', model: 'seedance-2.0-fast', parameters: { aspect_ratio: 'auto', duration: 15 }, prompt: '纸船轻轻漂过' };
const receipt = { conversationId: '582401', runId: '3571', localMessageId: 'local' };
const template = value => ({ template: JSON.stringify(value) });
const select = (key, values) => template({ key, option_list: values.map(option_key => ({ option_key })) });
function config(kind, upgrade = false) {
  const pic = kind === 'image';
  const id = pic ? 'Seedream 5.5' : 'seedance_v2.0';
  const selectors = pic ? [select('image_creation_ratio', ['auto', '9:21', '9:16', '16:9', '1:1']), select('transparent_mode', ['disable', 'enable'])]
    : [select('video-ratio', ['auto', '16:9']), template({ key: 'video-duration', lower_bound: 4, upper_bound: 15, step_length: 1,
      tag_starting_duration: 16, subscribe_config: { need_upgrade: true } })];
  const model = { id: 10, display_text: pic ? id : 'Seedance 2.0 Fast', option_key: id, subscribe_config: { need_upgrade: upgrade } };
  const alternate = pic ? { id: 11, display_text: 'Seedream 4.5', option_key: 'legacy-image' }
    : { id: 11, display_text: 'Seedance 2.0 Mini', option_key: 'seedance_v2.0_mini' };
  return { instruction_type: pic ? 4 : 18, instruction_item_list: [template({ selector_list: [
    template({ key: pic ? 'model' : 'video-model', id: 30, option_list: [model, alternate] }),
    template({ collaborated_dropdown_box_id: '30', configs: { 10: { id, selectors },
      11: { id: alternate.option_key, selectors: pic ? [selectors[0]] : selectors } } }),
  ] })] };
}
function renderer({ drop = false, failed = false, failUpload = 0, dropAttachments = false, billed = '', rawUrl, prior, ack = receipt, videoMenu, savedMode = '1', genParams } = {}) {
  const requests = [];
  const uploads = [];
  class UploaderService {
    async upload(file, callbacks) {
      uploads.push(file.name);
      if (uploads.length === failUpload) return callbacks.error();
      callbacks.complete({ uploadResult: file.type.startsWith('image/')
        ? { Uri: 'image/' + file.name, ImageWidth: 42, ImageHeight: 30 }
        : { Vid: 'clip_' + uploads.length, VideoMeta: { Duration: 4 } } });
      return file.name;
    }
  }
  const req = () => ({ UploaderService });
  req.m = { image: () => 'UploaderService addImageFile( uploader_service_upload' };
  const response = data => globalThis.Response.json({ data });
  const context = vm.createContext({
    performance: { getEntriesByType: () => [{ name: 'https://www.doubao.com/im/conversation/batch_get?aid=582478&device_id=test' }] },
    window: { neotix: { runtimeStorage: { get: async () => 'test' } },
      'chunk_@flow-web/desktop': { push: ([,, resolve]) => resolve(req) } },
    localStorage: { getItem: () => 'fixture' }, File: globalThis.File, atob: globalThis.atob,
    crypto: { randomUUID }, URL: globalThis.URL, URLSearchParams: globalThis.URLSearchParams,
    AbortController, AbortSignal: globalThis.AbortSignal, TextDecoder: globalThis.TextDecoder,
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
    fetch: async (url, options) => {
      const path = new globalThis.URL(url).pathname, body = JSON.parse(options.body);
      if (path.endsWith('/brief_list')) return response({ entry_list: [{ instruction_type: 4, item_id: 'i' }, { instruction_type: 18, item_id: 'v' }] });
      if (path.endsWith('/get_item_conf')) return response({ item_list: { i: { instruction_conf: config('image') }, v: { instruction_conf: videoMenu ?? config('video') } } });
      if (path.endsWith('/get_play_info') && body.vid === 'clip') return response({ play_infos: [{ main: 'https://media.byteimg.com/clip' }] });
      if (path !== '/chat/completion') throw new Error('unexpected request');
      requests.push(body);
      if (drop) throw new Error('lost ack');
      return new globalThis.Response('event: SSE_ACK\ndata: ' + JSON.stringify({
        ack_client_meta: { conversation_id: ack.conversationId }, query_list: [{ question_id: ack.runId }],
      }) + '\n\n');
    },
  });
  return {
    requests, uploads, evaluate: expression => vm.runInContext(expression, context), close: () => {},
    imRequest: async () => {
      const body = requests[0];
      if (!body) {
        if (prior === 'offline') throw new Error('disconnected');
        return { batch_get_conv_info_downlink_body: { conversation_info_list: prior ? [prior] : [] } };
      }
      const root = { user_type: 1, message_id: receipt.runId, local_message_id: body.messages[0].local_message_id,
        content_block: dropAttachments ? [] : body.messages[0].content_block,
        ext: { chat_ability: JSON.stringify(body.chat_ability) } };
      const generated = body.chat_ability.ability_type === 3
        ? { type: 1, image: { status: 2, image_ori: { url: 'https://media.byteimg.com/original' }, image_ori_raw: { url: rawUrl }, gen_params: genParams } }
        : { type: 2, video: { status: 3, vid: 'clip' } };
      const reply = { message_id: '3572', user_type: 2, bot_reply_message_id: receipt.runId,
        ...(failed ? { content_status: 500 } : {}),
        ext: { is_finish: '1', commerce_model_data_v1: JSON.stringify({ model_names: billed ? [billed] : [] }) },
        content_block: [{ content: body.chat_ability.ability_type === 3
          ? { rich_media_layout_block: { media: [{ type: 6, creation: generated }] } }
          : { creation_block: { creations: [generated] } } }] };
      return { batch_get_conv_info_downlink_body: { conversation_info_list: [{ conversation_id: receipt.conversationId, extra: JSON.stringify({ mode_id: savedMode }),
        messages: [...(body.client_meta.conversation_id && prior?.messages || []), root, reply] }] } };
    },
  };
}
const desktop = work => withApp(resolveApp('doubao', {}), work);

test('incomplete desktop replies are not mistaken for a removal of every model', async () => {
  for (const videoMenu of [{}, { instruction_type: 18, instruction_item_list: [] }]) {
    const client = renderer({ videoMenu });
    await expect(desktop(() => readMediaOptions(client))).rejects.toMatchObject({ code: 'DOUBAO_MENU_UNAVAILABLE' });
    expect(client.requests).toHaveLength(0);
  }
  expect(mediaOptions([], 'video')).toEqual([]);
});

test.each([image, video])('sends a single, isolated $kind skill request and returns only its original', async input => {
  const client = renderer(), accepted = vi.fn();
  expect((await desktop(() => readMediaOptions(client))).video[0].durations).toHaveLength(12);
  expect(client.requests).toHaveLength(0);
  const result = await desktop(() => generateMedia(client, input, new AbortController().signal, async () => {}, accepted));
  expect(client.requests).toHaveLength(1);
  expect(accepted).toHaveBeenCalledExactlyOnceWith(receipt.conversationId, result.turn, expect.objectContaining({
    controls: expect.objectContaining({ ratio: input.parameters.aspect_ratio }), attachmentDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
  }));
  expect(JSON.stringify(accepted.mock.calls[0])).not.toContain(input.prompt);
  const body = client.requests[0], pic = input.kind === 'image';
  expect(body.client_meta.conversation_id).toBe('');
  expect(body.option).toMatchObject({ need_create_conversation: true, agent_mode: 2, action_bar_skill_id: pic ? 3 : 17 });
  expect(body.option.conversation_init_ext).toEqual({ mode_id: '1' });
  expect(body.option.need_deep_think).toBe(0);
  expect(body.ext.use_deep_think).toBe('0');
  expect(body.option).not.toHaveProperty('model_config');
  expect(body.ext.agent_mode).toBe('2');
  expect(body.ext).not.toHaveProperty('chat_ability');
  const params = JSON.parse(body.chat_ability.ability_param);
  expect(params).toMatchObject(pic ? { ability_type: 1, ability_param: { model: 'Seedream 5.5', transparent: 'true', ratio: '9:21' } }
    : { model: 'seedance_v2.0', duration: 15, ratio: 'auto' });
  expect(body.messages[0].content_block[0].content.text_block.text).toContain(input.prompt);
  expect(result.url).toBe('https://media.byteimg.com/' + (pic ? 'original' : 'clip'));
});

test('rejects inaccessible models, invalid options, cancellation and account changes before dispatch', async () => {
  const client = renderer(), controller = new AbortController();
  const choices = mediaOptions([config('image', true)], 'image');
  expect(choices.map(m => [m.id, m.locked])).toEqual([['seedream-5.5', true], ['seedream-4.5', false]]);
  expect(() => mediaRequest(image, choices)).toThrow('所选模型');
  const options = mediaOptions([config('video')], 'video');
  expect(() => mediaRequest({ ...video, parameters: { duration: 16 } }, options)).toThrow('时长');
  expect(() => mediaRequest({ ...video, parameters: { aspect_ratio: '5:3' } }, options)).toThrow('比例');
  await expect(desktop(() => generateMedia(client, image, controller.signal, async () => { throw new Error('账号变化'); }))).rejects.toThrow('账号变化');
  await expect(desktop(() => generateMedia(client, image, controller.signal, async () => controller.abort()))).rejects.toThrow();
  expect(client.requests).toHaveLength(0);
});
const edit = { ...image, model: 'seedream-4.5', parameters: { aspect_ratio: 'auto' },
  referenceImages: [{ mimeType: 'image/png', base64: 'AQID' }, { mimeType: 'image/jpeg', base64: 'BAUG' }] };
const runEdit = client => desktop(() => generateMedia(client, edit, new AbortController().signal, async () => {}));

test.each(['1:2', '9:21'])('sends %s in the normal image field without an advertised preset', ratio => {
  const choices = mediaOptions([config('image')], 'image').map(row => ({ ...row, ratios: ['16:9'] }));
  for (const input of [image, edit]) {
    const request = mediaRequest({ ...input, parameters: { ...input.parameters, aspect_ratio: ratio } }, choices);
    expect(JSON.parse(request.mediaAbility.ability_param).ability_param.ratio).toBe(ratio);
    expect(request.message).toContain(ratio);
  }
  const videos = mediaOptions([config('video')], 'video');
  expect(() => mediaRequest({ ...video, parameters: { ...video.parameters, aspect_ratio: ratio } }, videos)).toThrow('比例');
  expect(() => mediaRequest({ ...image, parameters: { ...image.parameters, aspect_ratio: '6:11' } }, choices)).toThrow('比例');
});

test('preserves explicit image ratio restrictions from the desktop account', () => {
  const entry = config('image');
  const controls = JSON.parse(entry.instruction_item_list[0].template).selector_list.map(row => JSON.parse(row.template));
  controls[1].configs[10].selectors[0] = template({ key: 'image_creation_ratio', option_list: [
    { option_key: '16:9' }, { option_key: '1:2', disabled: true }, { option_key: '9:21', subscribe_config: { need_upgrade: true } },
  ] });
  const choices = mediaOptions([{ ...entry, instruction_item_list: [template({ selector_list: controls.map(template) })] }], 'image');
  for (const ratio of ['1:2', '9:21']) {
    expect(() => mediaRequest({ ...image, parameters: { ...image.parameters, aspect_ratio: ratio } }, choices)).toThrow('比例');
  }
});

function videoMenuWithInputs(name, extra, rules = []) {
  const entry = config('video');
  const controls = JSON.parse(entry.instruction_item_list[0].template).selector_list.map(row => JSON.parse(row.template));
  const options = controls[0].option_list;
  const option = options.find(item => item.display_text === name) ?? options[0];
  Object.assign(option, { display_text: name, extra });
  controls[1].configs[option.id].selectors.push(template({ model_input_rule: rules }));
  return { ...entry, instruction_item_list: [template({ selector_list: controls.map(template) })] };
}

test('excludes ambiguous native options that share the same canvas identifier', () => {
  const entry = config('video');
  const controls = JSON.parse(entry.instruction_item_list[0].template).selector_list;
  const menu = JSON.parse(controls[0].template);
  menu.option_list[0].display_text = menu.option_list[1].display_text;
  controls[0] = template(menu);
  entry.instruction_item_list = [template({ selector_list: controls })];
  expect(mediaOptions([entry], 'video')).toEqual([]);
});

function videoVersions({ standardKey = 'seedance_v2.0_std', locked = false } = {}) {
  const entry = config('video');
  const [menu, links] = JSON.parse(entry.instruction_item_list[0].template).selector_list.map(row => JSON.parse(row.template));
  menu.option_list.unshift({ id: 12, display_text: 'Seedance 2.0', option_key: standardKey, subscribe_config: { need_upgrade: locked } });
  links.configs[12] = { ...links.configs[10], id: standardKey };
  for (const option of menu.option_list) option.extra = { i2v_can_choose_ratio: '1' };
  entry.instruction_item_list = [template({ selector_list: [template(menu), template(links)] })];
  return entry;
}

test.each([
  ['seedance-2.0-fast', 'Seedance 2.0 Fast', 'seedance_v2.0'],
  ['seedance-2.0-mini', 'Seedance 2.0 Mini', 'seedance_v2.0_mini'],
  ['seedance-2.0', 'Seedance 2.0', 'seedance_v2.0_std'],
])('sends the exact option for %s in a continued chat with or without a reference', async (model, name, key) => {
  for (const withImage of [false, true]) {
    const client = renderer({ videoMenu: videoVersions(), billed: name, prior });
    const input = { ...video, model, ...(withImage && { referenceImages: edit.referenceImages.slice(0, 1) }) };
    const result = await continuation(client, input);
    expect(client.requests).toHaveLength(1);
    const [body] = client.requests;
    expect(body.option).toMatchObject({ need_create_conversation: false, agent_mode: 2, action_bar_skill_id: 17 });
    expect(body.ext.agent_mode).toBe('2');
    const params = JSON.parse(body.chat_ability.ability_param);
    expect(params).toMatchObject({ model: key, ratio: 'auto', duration: 15 });
    const submitted = params.input_box_content.user_input_content;
    expect(submitted).toContain('请使用 ' + name + ' 生成 1 个 15 秒的视频。生成方式为' + (withImage ? '图生视频' : '文生视频') + '，自动选择画幅，分辨率为默认。');
    expect(params).not.toHaveProperty('resolution');
    expect(submitted).toContain('我的提示词原文：\n' + video.prompt + '\n\n');
    expect(submitted).toMatch(/请严格按照我的提示词原文生成视频，不要改写、润色、扩写或删减我的提示词。$/);
    expect(submitted).not.toContain(key);
    expect(body.messages[0].content_block.at(-1).content.text_block.text).toBe('生成视频：' + submitted);
    expect(body.client_meta.conversation_id).toBe(anchor.conversationId);
    expect(result.actualModel).toBe(name);
    expect(client.uploads).toHaveLength(withImage ? 1 : 0);
  }
});

test('uses the latest native key for a selected version after a menu update', async () => {
  const client = renderer({ videoMenu: videoVersions({ standardKey: 'rotated-key' }) });
  await desktop(() => generateMedia(client, { ...video, model: 'seedance-2.0' }, new AbortController().signal, async () => {}));
  expect(JSON.parse(client.requests[0].chat_ability.ability_param).model).toBe('rotated-key');
});

test('stops on locked or ambiguous desktop keys before uploading or dispatching', async () => {
  for (const [videoMenu, model] of [
    [videoVersions({ locked: true }), 'seedance-2.0'],
    [videoVersions({ locked: true, standardKey: 'seedance_v2.0' }), 'seedance-2.0-fast'],
  ]) {
    const client = renderer({ videoMenu });
    const input = { ...video, model, referenceImages: edit.referenceImages.slice(0, 1) };
    await expect(desktop(() => generateMedia(client, input, new AbortController().signal, async () => {})))
      .rejects.toThrow(/模型/);
    expect(client.requests).toHaveLength(0);
    expect(client.uploads).toHaveLength(0);
  }
});

test('never treats echoed video parameters as a model report or retries an unexpected model', async () => {
  const run = client => desktop(() => generateMedia(client, video, new AbortController().signal, async () => {}));
  expect(await run(renderer())).not.toHaveProperty('actualModel');
  const client = renderer({ billed: 'Seedance 2.0' });
  await expect(run(client)).resolves.toMatchObject({ actualModel: 'Seedance 2.0', url: 'https://media.byteimg.com/clip' });
  expect(client.requests).toHaveLength(1);
  expect(JSON.parse(client.requests[0].chat_ability.ability_param).model).toBe('seedance_v2.0');
  await expect(run(renderer({ billed: 'unrelated' }))).rejects.toThrow(/型号/);
});

test('parses current and legacy input rules without inferring other attachments from a model name', () => {
  const model = (name, ...args) => mediaOptions([videoMenuWithInputs(name, ...args)], 'video').find(row => row.name === name);
  const extra = { ref_media_info: JSON.stringify({ max_ref_image_count: 10, max_ref_video_count: 1, max_ref_video_duration: 15 }) };
  expect(model('Seedance 2.0 Fast', extra)).toMatchObject({ maxReferences: 10, maxVideoReferences: 1, maxVideoSeconds: 15 });
  expect(model('Seedance 2.0 Mini', { i2v_can_choose_ratio: '1' })).toMatchObject({ model: 'seedance_v2.0_mini', maxReferences: 1 });
  expect(model('Seedance 2.5', {})).not.toHaveProperty('maxReferences');
  const rules = ['image', 'video', 'audio'].map(type => ({ type, max_count: 50 }));
  expect(model('Seedance 2.5', extra, rules)).toMatchObject({ maxReferences: 30, maxVideoReferences: 10, maxAudioReferences: 10 });
  expect(model('Seedance 2.5 Flash', extra, rules)).toMatchObject({ maxReferences: 10, maxVideoReferences: 5, maxAudioReferences: 5 });
  expect(model('Seedance 2.5', extra, [{ type: 'image', max_count: 2 }])).not.toHaveProperty('maxVideoReferences');
});

test('sends ordered Seedance references once and refuses incomplete or over-limit mixed inputs', async () => {
  const videoMenu = videoMenuWithInputs('Seedance 2.5', {}, [
    { type: 'image', max_count: 30 }, { type: 'video', max_count: 10 }, { type: 'audio', max_count: 10 },
    { type: 'mixed', sub_type: ['video', 'audio'], max_total_duration: 8 },
  ]);
  const input = { ...video, model: 'seedance-2.5', referenceImages: edit.referenceImages,
    referenceVideos: [{ readBase64: async () => 'AQID', mimeType: 'video/mp4', durationSeconds: 4 }],
    referenceAudios: [{ readBase64: async () => 'BAUG', mimeType: 'audio/mpeg', durationSeconds: 4 }] };
  const run = (client, data = input) => desktop(() => generateMedia(client, data, new AbortController().signal, async () => {}));
  const client = renderer({ videoMenu });
  await expect(run(client)).resolves.toMatchObject({ url: 'https://media.byteimg.com/clip' });
  expect(client.requests).toHaveLength(1);
  const sent = client.requests[0].messages[0].content_block[0].content.attachment_block.attachments;
  expect(sent.map(file => file.image?.uri || file.media?.vid)).toEqual(['image/reference-1.png', 'image/reference-2.jpg', 'clip_3', 'clip_4']);
  expect(sent.slice(2).map(file => file.media.media_type)).toEqual([2, 1]);
  const overflow = renderer({ videoMenu });
  await expect(run(overflow, { ...input, referenceAudios: [...input.referenceAudios, ...input.referenceAudios] })).rejects.toThrow('合计');
  expect(overflow.uploads).toHaveLength(0);
  expect(overflow.requests).toHaveLength(0);
  const partial = renderer({ videoMenu, failUpload: 4 });
  await expect(run(partial)).rejects.toThrow('上传失败');
  expect(partial.requests).toHaveLength(0);
  const missing = renderer({ videoMenu, dropAttachments: true });
  await expect(run(missing)).rejects.toThrow('参考素材');
  expect(missing.requests).toHaveLength(1);
});

const anchor = { conversationId: receipt.conversationId, runId: '3000', localMessageId: 'old' };
const prior = { conversation_id: anchor.conversationId, status: 1, extra: '{"mode_id":"1"}', messages: [
  { user_type: 1, message_id: anchor.runId, local_message_id: anchor.localMessageId, ext: { chat_ability: '{"ability_type":3}' } },
  { user_type: 2, message_id: '3001', bot_reply_message_id: anchor.runId, ext: { is_finish: '1' },
    content_block: [{ content: { creation_block: { creations: [{ type: 1,
      image: { status: 2, image_ori_raw: { url: 'https://media.byteimg.com/old' } } }] } } }] },
] };
const continuation = (client, input = image) => desktop(() => generateMedia(client,
  { ...input, previousTurn: anchor }, new AbortController().signal, async () => {}));

test('continues a confirmed video by the exact local confirmation ID even without skill metadata', async () => {
  const confirmed = structuredClone(prior);
  confirmed.messages[0].ext = {};
  confirmed.messages[0].content_block = [{ content: { text_block: { text: '确认按以上参数生成 1 条视频。' } } }];
  confirmed.messages[1].content_block = [{ content: { creation_block: { creations: [
    { type: 2, video: { status: 2, url: 'https://media.byteimg.com/old-clip' } },
  ] } } }];
  const client = renderer({ prior: confirmed });
  await continuation(client, edit);
  expect(client.requests).toHaveLength(1);
  expect(client.requests[0].client_meta.conversation_id).toBe(anchor.conversationId);
  expect(client.requests[0].option.need_create_conversation).toBe(false);
});

test.each([
  [image, 'A vertical semi-real Japanese CG film still, set at 9:16 AM.'],
  [edit, 'A vertical 9:16 semi-real Japanese CG film still, set at 9:16 AM.'],
])('applies horizontal framing consistently in a shared $model turn without changing the node prompt', async (input, prompt) => {
  const client = renderer({ prior });
  const node = { ...input, prompt, parameters: { ...input.parameters, aspect_ratio: '16:9' } };
  await continuation(client, node);
  expect(client.requests).toHaveLength(1);
  const [body] = client.requests;
  const params = JSON.parse(body.chat_ability.ability_param).ability_param;
  const submitted = params.input_box_content.user_input_content;
  expect(params.ratio).toBe('16:9');
  expect(submitted).toContain('A horizontal semi-real Japanese CG film still, set at 9:16 AM.');
  expect(submitted).toMatch(/16:9.*横版.*宽大于高/);
  expect(body.messages[0].content_block.at(-1).content.text_block.text).toBe('生成图片：' + submitted);
  expect(client.uploads).toHaveLength(input.referenceImages?.length || 0);
  expect(node.prompt).toBe(prompt);
});

test.each([
  ['9:16', '横屏 16:9 构图，海面上飘着小船。', '竖版构图，海面上飘着小船。', '高大于宽'],
  ['16:9', '9:16竖版海报，山与海', '横版海报，山与海', '宽大于高'],
  ['16:9', '画幅比例：9：16，竖线图案', '画幅比例：16:9，竖线图案', '宽大于高'],
  ['1:1', 'A horizontal image of a vertical garden', 'A square image of a vertical garden', '宽高相等'],
  ['16:9', 'A vertical line in a film still', 'A vertical line in a film still', '宽大于高'],
  ['16:9', 'A vertical garden with a clock at 9:16, “竖屏 9:16” --ar 9:16', 'A vertical garden with a clock at 9:16, “竖屏 9:16” --ar 16:9', '宽大于高'],
])('only changes explicit framing, preserving the scene for %s (%s)', (ratio, prompt, expected, shape) => {
  const input = { ...image, prompt, parameters: { ...image.parameters, aspect_ratio: ratio } };
  const request = mediaRequest(input, mediaOptions([config('image')], 'image'));
  expect(request.message.split('\n')[0]).toBe('生成图片：' + expected);
  expect(request.message).toContain(ratio);
  expect(request.message).toContain(shape);
});

test.each([[image, 'auto'], [edit, 'auto']])('keeps the original wording and isolates references with automatic framing ($0.model)', (input, aspect_ratio) => {
  const prompt = 'A vertical 9:16 film still with a horizontal line.';
  const output = mediaRequest({ ...input, prompt, parameters: { ...input.parameters, aspect_ratio } }, mediaOptions([config(input.kind)], input.kind));
  const params = JSON.parse(output.mediaAbility.ability_param);
  const submitted = params.ability_param.input_box_content.user_input_content;
  expect(output.message).toBe('生成图片：' + submitted);
  expect(submitted).toContain(prompt);
  expect(submitted).toContain('忽略历史对话');
  expect(submitted).not.toContain('宽高比固定');
  if (input === edit) expect(submitted).toContain('仅使用本次上传的 2 张图片');
  else expect(submitted).not.toContain('本次上传');
});

test('binds an unchanged-background edit to the current image in the message and skill input', async () => {
  const prompt = '改成红色，其他不变';
  const client = renderer({ prior });
  await continuation(client, { ...edit, prompt, referenceImages: edit.referenceImages.slice(0, 1) });
  const body = client.requests[0];
  const [files, text] = body.messages[0].content_block;
  const submitted = JSON.parse(body.chat_ability.ability_param).ability_param.input_box_content.user_input_content;
  expect(text.content.text_block.text).toBe('生成图片：' + submitted);
  expect(submitted).toContain('仅以本次上传的 1 张图片为底图');
  expect(submitted).toContain('忽略历史对话');
  expect(submitted.endsWith(prompt)).toBe(true);
  expect(files.content.attachment_block.attachments).toHaveLength(1);
  const multi = mediaRequest({ ...edit, prompt: '@image2 参考 @image1，海报写着 @image3' }, mediaOptions([config('image')], 'image'));
  expect(multi.message).toContain('@image2 指第 2 张参考图，@image1 指第 1 张参考图');
  expect(multi.message).not.toContain('@image3 指');
  expect(multi.message).not.toContain('为底图');
});

test('keeps a paid edit but flags the tool using an earlier base alongside the sole current upload, retiring that chat', async () => {
  const genParams = { img_uri: 'image/old', img_uris: ['image/old', 'image/reference-1.png'] };
  const client = renderer({ prior, genParams });
  const single = { ...edit, referenceImages: edit.referenceImages.slice(0, 1) };
  const result = await continuation(client, single);
  expect(result).toMatchObject({ referenceMismatch: true, url: 'https://media.byteimg.com/original' });
  expect(JSON.stringify(result)).not.toContain('image/old');
  expect(client.requests).toHaveLength(1);
  const previous = (await client.imRequest()).batch_get_conv_info_downlink_body.conversation_info_list[0];
  const next = renderer({ prior: previous, genParams: JSON.stringify({ img_uris: ['image/reference-1.png'] }) });
  const clean = await desktop(() => generateMedia(next, { ...single, previousTurn: result.turn },
    new AbortController().signal, async () => {}));
  expect(next.requests[0].option.need_create_conversation).toBe(true);
  expect(next.requests).toHaveLength(1);
  expect(clean).not.toHaveProperty('referenceMismatch');
});

test('handles missing reports and intentional multi-image ordering without flagging a foreign reference', async () => {
  for (const genParams of [undefined, {}, 'incomplete', { img_uri: 'image/reference-2.jpg',
    img_uris: ['image/reference-2.jpg', 'image/reference-1.png'] }]) {
    expect(await runEdit(renderer({ genParams }))).not.toHaveProperty('referenceMismatch');
  }
});

test('text-only image results distinguish unexpected message attachments from extra tool references', () => {
  const request = mediaRequest(image, mediaOptions([config('image')], 'image'));
  const foreign = { type: 1, image: { status: 2, image_ori: { url: 'mixed' }, gen_params: { img_uris: ['image/old'] } } };
  const creations = [foreign];
  const root = { message_id: receipt.runId, ext: { chat_ability: JSON.stringify(request.mediaAbility) } };
  const snapshot = { result: receipt, root, messages: [{ user_type: 2, bot_reply_message_id: receipt.runId,
    content_block: [{ content: { creation_block: { creations } } }] }] };
  expect(mediaResult(snapshot, receipt, 'image', request)).toEqual({ url: 'mixed', referenceMismatch: true });
  creations.push({ type: 1, image: { status: 2, image_ori: { url: 'clean' }, gen_params: { img_uris: [] } } });
  expect(mediaResult(snapshot, receipt, 'image', request)).toEqual({ url: 'clean' });
  root.content_block = [{ content: { attachment_block: { attachments: [{ type: 1, image: { uri: 'image/old' } }] } } }];
  expect(() => mediaResult(snapshot, receipt, 'image', request)).toThrow('参考图');
});

test.each(['480p', '720p', '1080p'])('projects Fast settings and only real references without rewriting the prompt (%s)', async quality => {
  const prompt = '@image1在扫地。\n海报写着“9:16”。';
  const input = { ...video, prompt, referenceImages: edit.referenceImages.slice(0, 1),
    parameters: { aspect_ratio: '16:9', duration: 4, preferred_resolution: quality } };
  const client = renderer({ videoMenu: videoVersions(), prior });
  await continuation(client, input);
  const body = client.requests[0], params = JSON.parse(body.chat_ability.ability_param);
  const text = params.input_box_content.user_input_content;
  expect(text).toBe(`请使用 Seedance 2.0 Fast 生成 1 个 4 秒的视频。生成方式为图生视频，画幅比例为 16:9，分辨率为 ${quality}。\n` +
    `请仅参考本次上传的 1 张图片。@image1 指第 1 张参考图。\n\n我的提示词原文：\n${prompt}\n\n` +
    '请严格按照我的提示词原文生成视频，不要改写、润色、扩写或删减我的提示词。');
  expect(body.messages[0].content_block.at(-1).content.text_block.text).toBe('生成视频：' + text);
  expect(params).toMatchObject({ model: 'seedance_v2.0', ratio: '16:9', duration: 4 });
  expect(params).not.toHaveProperty('resolution');
  expect(params).not.toHaveProperty('preferred_resolution');
  expect(input.prompt).toBe(prompt);
  expect(client.uploads).toHaveLength(1);
  const noFile = mediaRequest({ ...video, prompt }, mediaOptions([config('video')], 'video'));
  expect(noFile.message).toContain(prompt);
  expect(noFile.message).not.toContain('@image1 指');
});

test('uses the upload index within each media type without changing unrelated words or unavailable numbers', () => {
  const clip = { durationSeconds: 2 };
  const input = { ...video, prompt: '@image10追赶@image1，参考@video1的运镜，配上@audio1。@image11 mail@image1.com @image1x',
    referenceImages: Array(10).fill({}), referenceVideos: [clip], referenceAudios: [clip] };
  const options = mediaOptions([videoMenuWithInputs('Seedance 2.0 Fast', {}, [
    { type: 'image', max_count: 10 }, { type: 'video', max_count: 1 }, { type: 'audio', max_count: 1 },
  ])], 'video');
  const { message } = mediaRequest(input, options);
  expect(message).toContain('@image10 指第 10 张参考图，@image1 指第 1 张参考图，@video1 指第 1 段参考视频，@audio1 指第 1 段参考音频。');
  expect(message).toContain('\n' + input.prompt + '\n');
  expect(message).not.toContain('@image11 指');
});

test('native resolution follows the live options, with no fallback for locked or stale selections', async () => {
  const entry = config('video');
  const controls = JSON.parse(entry.instruction_item_list[0].template).selector_list.map(row => JSON.parse(row.template));
  const selector = template({ key: 'video-resolution', option_list: [
    { option_key: '720p' }, { option_key: '1080p' }, { option_key: '4k', subscribe_config: { need_upgrade: true } },
    { option_key: '480p', disabled: true }, { option_key: 'other' },
  ] });
  controls[1].configs[10].selectors.push(selector);
  entry.instruction_item_list = [template({ selector_list: controls.map(template) })];
  const menu = mediaOptions([entry], 'video');
  expect(menu[0].resolutions).toEqual(['720p', '1080p']);
  const selected = { ...video, parameters: { ...video.parameters, resolution: '1080p' } };
  const client = renderer({ videoMenu: entry });
  await desktop(() => generateMedia(client, selected, new AbortController().signal, async () => {}));
  const sent = JSON.parse(client.requests[0].chat_ability.ability_param);
  expect(sent.resolution).toBe('1080p');
  expect(sent.input_box_content.user_input_content).toContain('分辨率为 1080p');
  expect(() => mediaRequest({ ...video, parameters: { ...video.parameters, resolution: '4k' } }, menu)).toThrow('分辨率');
  expect(() => mediaRequest({ ...video, parameters: { ...video.parameters, preferred_resolution: '480p' } }, menu)).toThrow('分辨率');
  expect(() => mediaRequest(selected, mediaOptions([config('video')], 'video'))).toThrow('分辨率');
});

test.each([image, edit, video])('leaves a stored Work thread intact even when its last message was sent as Chat ($model)', async input => {
  const work = { ...prior, extra: JSON.stringify({ mode_id: '3', agent_mode_last_used: '2', model_item_key: '9',
    agent_task_param: JSON.stringify({ runtime_type: 1 }) }),
    messages: [{ ...prior.messages[0], ext: { ...prior.messages[0].ext, agent_mode: '2' } }] };
  const client = renderer({ prior: work });
  const modes = [];
  await continuation(client, { ...input, onConversationMode: mode => modes.push(mode) });
  expect(client.requests).toHaveLength(1);
  const [body] = client.requests;
  expect(body.client_meta.conversation_id).toBe('');
  expect(body.option).toMatchObject({ need_create_conversation: true, need_deep_think: 0, agent_mode: 2 });
  expect(body.option.conversation_init_ext).toEqual({ mode_id: '1' });
  expect(client.uploads).toHaveLength(input.referenceImages?.length || 0);
  expect(modes).toEqual(['chat']);
});

test.each([
  [{ conv_extra: { mode_id: 1 }, extra: undefined }, true],
  [{ extra: { mode_id: 1 } }, true],
  [{ conv_extra: '{"mode_id":"3"}' }, false],
  [{ extra: '{"mode_id":"3"}', conv_extra: { mode_id: 1 } }, false],
  [{ extra: '{"agent_mode_last_used":"2"}' }, false],
  [{ extra: undefined }, false],
  [{ extra: 'malformed' }, false],
])('checks the saved mode before reusing a project conversation (%j)', async (metadata, reuse) => {
  const client = renderer({ prior: { ...prior, ...metadata } });
  await continuation(client, video);
  expect(client.requests).toHaveLength(1);
  expect(client.requests[0].client_meta.conversation_id).toBe(reuse ? anchor.conversationId : '');
});

test('keeps an already accepted result and reports the actual stored mode without resubmitting', async () => {
  const client = renderer({ savedMode: '3' });
  const modes = [];
  const result = await continuation(client, { ...video, onConversationMode: mode => modes.push(mode) });
  expect(result.url).toBe('https://media.byteimg.com/clip');
  expect(modes).toEqual(['work']);
  expect(client.requests).toHaveLength(1);
});

test.each([{ text_block: { text: '请先确认参数：视频生成参数确认' } }, { interaction_ask_block: { status: 1 } }])(
  'does not submit the next node into an earlier confirmation prompt', async content => {
    const pending = structuredClone(prior);
    pending.messages[1].content_block = [{ content }];
    const client = renderer({ prior: pending });
    await continuation(client, video);
    expect(client.requests).toHaveLength(1);
    expect(client.requests[0].client_meta.conversation_id).toBe('');
    expect(client.requests[0].option.need_create_conversation).toBe(true);
  });

test.each([image, edit, video])('continues only the project chat for $model and ignores the previous image', async input => {
  const client = renderer({ prior });
  const result = await continuation(client, input);
  expect(client.requests).toHaveLength(1);
  const [body] = client.requests;
  expect(body.client_meta.conversation_id).toBe(anchor.conversationId);
  expect(body.option.need_create_conversation).toBe(false);
  expect(body.option.aggregate_params).toMatchObject({ mode_id: '1', agent_mode: '2' });
  expect(body.option.aggregate_params).not.toHaveProperty('model_item_key');
  expect(body.option).not.toHaveProperty('conversation_init_ext');
  expect(body.option.agent_mode).toBe(2);
  expect(body.ext.agent_mode).toBe('2');
  expect(body.option).not.toHaveProperty('conversation_init_option');
  expect(body.option.general_task_param.need_modify_conversation).toBe(false);
  expect(body.option.action_bar_skill_id).toBe(input.kind === 'image' ? 3 : 17);
  expect(body.chat_ability).toEqual(mediaRequest(input, mediaOptions([config(input.kind)], input.kind)).mediaAbility);
  expect(client.uploads).toHaveLength(input.referenceImages?.length || 0);
  expect(result.turn).toEqual({ conversationId: receipt.conversationId, runId: receipt.runId,
    localMessageId: body.messages[0].local_message_id });
  expect(result.url).toBe('https://media.byteimg.com/' + (input.kind === 'image' ? 'original' : 'clip'));
});

test.each([image, video])('recovers a lost $kind acknowledgement only by its own message ID', async input => {
  const client = renderer({ prior, drop: true });
  let saved;
  const onDispatch = (turn, proof) => {
    expect(client.requests).toHaveLength(0);
    saved = structuredClone({ turn, proof });
  };
  const result = await desktop(() => generateMedia(client, { ...input, previousTurn: anchor, onDispatch },
    new AbortController().signal, async () => {}));
  expect(result.turn.runId).toBe(receipt.runId);
  expect(saved.turn).toEqual({ conversationId: anchor.conversationId, localMessageId: result.turn.localMessageId, runId: '' });
  expect(JSON.stringify(saved)).not.toContain(input.prompt);
  expect(client.requests).toHaveLength(1);

  const recovered = vi.fn();
  const retry = (partial, proof = saved.proof) => desktop(() => recoverMediaTurn(client, partial, input.kind, proof,
    new AbortController().signal, async () => {}, recovered));
  await expect(retry(saved.turn)).resolves.toEqual(result.turn);
  expect(recovered).toHaveBeenCalledExactlyOnceWith(result.turn);
  for (const change of [{ localMessageId: randomUUID() }, { conversationId: '111' }, { conversationId: '' }]) {
    await expect(retry({ ...saved.turn, ...change })).rejects.toMatchObject({ code: 'DOUBAO_MEDIA_PENDING' });
  }
  await expect(retry(saved.turn, { ...saved.proof, messageDigest: 'a'.repeat(64) })).rejects.toMatchObject({ code: 'DOUBAO_MEDIA_PENDING' });
  await expect(retry(saved.turn, { ...saved.proof, attachmentDigest: 'b'.repeat(64) })).rejects.toMatchObject({ code: 'DOUBAO_MEDIA_PENDING' });
  expect(recovered).toHaveBeenCalledTimes(1);
  expect(client.requests).toHaveLength(1);
});

test('keeps a real acknowledgement recoverable if writing its checkpoint fails', async () => {
  const client = renderer();
  await expect(desktop(() => generateMedia(client, image, new AbortController().signal, async () => {},
    () => { throw new Error('busy'); }))).rejects.toMatchObject({ code: 'DOUBAO_MEDIA_PENDING' });
  expect(client.requests).toHaveLength(1);
});

test('unknown new chat remains uncertain and a failed checkpoint prevents dispatch', async () => {
  const client = renderer({ drop: true });
  const submit = onDispatch => desktop(() => generateMedia(client, { ...image, onDispatch }, new AbortController().signal, async () => {}));
  await expect(submit(() => { throw new Error('disk full'); })).rejects.toThrow('未发送');
  expect(client.requests).toHaveLength(0);
  const record = vi.fn();
  await expect(submit(record)).rejects.toMatchObject({ code: 'DOUBAO_MEDIA_PENDING' });
  expect(record.mock.calls[0][0]).toMatchObject({ conversationId: '', runId: '' });
  expect(client.requests).toHaveLength(1);
});

test('never offers a disabled duration or silently unlocks an unknown subscription threshold', () => {
  const menu = config('video');
  const outer = JSON.parse(menu.instruction_item_list[0].template);
  const inner = JSON.parse(outer.selector_list[1].template);
  const control = inner.configs[10].selectors[1];
  const options = JSON.parse(control.template);
  const durations = patch => {
    control.template = JSON.stringify({ ...options, ...patch });
    outer.selector_list[1] = template(inner);
    menu.instruction_item_list[0] = template(outer);
    return mediaOptions([menu], 'video').find(row => row.id === video.model)?.durations;
  };
  expect(durations({ tag_starting_duration: 10 })).toEqual([4,5,6,7,8,9]);
  expect(durations({ disabled: true })).toBeUndefined();
  expect(durations({ tag_starting_duration: undefined })).toBeUndefined();
  expect(durations({ tag_starting_duration: 'invalid' })).toBeUndefined();
});

test('reuses an accepted question after a failed video and never binds a lost acknowledgement', async () => {
  const accepted = vi.fn();
  const client = renderer({ prior, failed: true });
  const submit = c => desktop(() => generateMedia(c, { ...video, previousTurn: anchor },
    new AbortController().signal, async () => {}, accepted));
  await expect(submit(client)).rejects.toThrow('生成失败');
  const body = client.requests[0];
  const turn = { conversationId: receipt.conversationId, runId: receipt.runId, localMessageId: body.messages[0].local_message_id };
  expect(accepted).toHaveBeenCalledExactlyOnceWith(receipt.conversationId, turn, expect.any(Object));
  const previous = (await client.imRequest()).batch_get_conv_info_downlink_body.conversation_info_list[0];
  delete previous.messages.find(m => m.message_id === turn.runId).ext.chat_ability;
  const next = renderer({ prior: previous, drop: true });
  await expect(desktop(() => generateMedia(next, { ...image, previousTurn: turn },
    new AbortController().signal, async () => {}, accepted))).rejects.toThrow('尚未确认');
  expect(next.requests).toHaveLength(1);
  expect(next.requests[0].client_meta.conversation_id).toBe(receipt.conversationId);
  expect(next.requests[0].option.need_create_conversation).toBe(false);
  expect(accepted).toHaveBeenCalledTimes(1);
});

test('leaves deleted, archived and manually continued chats alone before the single submission', async () => {
  for (const previous of [undefined, { ...prior, status: 8 },
    { ...prior, messages: [{ user_type: 1, message_id: anchor.runId }] },
    { ...prior, messages: [...prior.messages, { user_type: 1, message_id: '3010' }] },
    { ...prior, messages: [{ ...prior.messages[0], local_message_id: 'foreign' }] }]) {
    const client = renderer({ prior: previous });
    await continuation(client);
    expect(client.requests).toHaveLength(1);
    expect(client.requests[0].option.need_create_conversation).toBe(true);
  }
});

test('stops on a failed lookup or a wrong acknowledgement without retrying in a fresh chat', async () => {
  const offline = renderer({ prior: 'offline' });
  await expect(continuation(offline, edit)).rejects.toThrow('未提交');
  expect(offline.uploads).toHaveLength(0);
  expect(offline.requests).toHaveLength(0);
  for (const ack of [{ ...receipt, conversationId: '789' }, anchor]) {
    const client = renderer({ prior, ack });
    await expect(continuation(client)).rejects.toThrow('尚未确认');
    expect(client.requests).toHaveLength(1);
  }
});

test.each([image, edit])('prefers the supplied source over the display copy for $model', async input => {
  const rawUrl = 'https://media.byteimg.com/source?signature=test';
  const client = renderer({ rawUrl });
  const result = await desktop(() => generateMedia(client, input, new AbortController().signal, async () => {}));
  expect(result).toMatchObject({ url: rawUrl, fallbackUrl: 'https://media.byteimg.com/original' });
  expect(client.requests).toHaveLength(1);
});

test('never pairs a source with a different creation or accepts a partial source', () => {
  const request = mediaRequest(image, mediaOptions([config('image')], 'image'));
  const creations = [
    { type: 1, image: { status: 1, image_ori_raw: { url: 'https://media.byteimg.com/partial' } } },
    { type: 1, image: { status: 2, image_ori_raw: { url: 'https://media.byteimg.com/source' } } },
    { type: 1, image: { status: 2, image_ori: { url: 'https://media.byteimg.com/another' } } },
  ];
  const snapshot = { result: receipt, root: { message_id: receipt.runId, ext: { chat_ability: JSON.stringify(request.mediaAbility) } },
    messages: [{ user_type: 2, bot_reply_message_id: receipt.runId, content_block: [{ content: { creation_block: { creations } } }] }] };
  expect(mediaResult(snapshot, receipt, 'image', request)).toEqual({ url: 'https://media.byteimg.com/source' });
});

test('prefers a completed matching image from this turn with its own fallback and still returns an unmatched original', () => {
  const makeRequest = aspect_ratio => mediaRequest({ ...image, parameters: { ...image.parameters, aspect_ratio } },
    mediaOptions([config('image')], 'image'));
  const creation = (name, width, height, status = 2) => ({ type: 1, image: { status, image_ori_raw: { url: name, width, height },
    image_ori: { url: name + '-display', width, height } } });
  const creations = [creation('pending', 1920, 1080, 1), creation('portrait', 1152, 2047), creation('wide', 2047, 1152)];
  const result = ratio => {
    const request = makeRequest(ratio);
    const snapshot = { result: receipt, root: { message_id: receipt.runId, ext: { chat_ability: JSON.stringify(request.mediaAbility) } },
      messages: [{ user_type: 2, bot_reply_message_id: receipt.runId, content_block: [{ content: { creation_block: { creations } } }] }] };
    return mediaResult(snapshot, receipt, 'image', request);
  };
  expect(result('16:9')).toEqual({ url: 'wide', fallbackUrl: 'wide-display' });
  expect(result('auto')).toEqual({ url: 'portrait', fallbackUrl: 'portrait-display' });
  expect(result('1:1')).toEqual({ url: 'portrait', fallbackUrl: 'portrait-display' });
  creations.pop();
  expect(result('16:9')).toEqual({ url: 'portrait', fallbackUrl: 'portrait-display' });
});

test('routes the chosen version, attaches only the submitted images in order, and omits unsupported background', async () => {
  const client = renderer();
  await runEdit(client);
  expect(client.requests).toHaveLength(1);
  const [body] = client.requests;
  const params = JSON.parse(body.chat_ability.ability_param).ability_param;
  expect(params.model).toBe('legacy-image');
  expect(params).not.toHaveProperty('transparent');
  const [files, text] = body.messages[0].content_block;
  expect(files.block_type).toBe(10052);
  expect(files.content.attachment_block.attachments.map(file => file.image.uri)).toEqual(['image/reference-1.png', 'image/reference-2.jpg']);
  expect(text.content.text_block.text).toContain(edit.prompt);
  expect(JSON.stringify(body)).not.toContain('AQID');
  const mini = mediaRequest({ ...video, model: 'seedance-2.0-mini' }, mediaOptions([config('video')], 'video'));
  expect(JSON.parse(mini.mediaAbility.ability_param).model).toBe('seedance_v2.0_mini');
});
test('never submits a partial upload and never accepts a text-only result for an edit', async () => {
  const failed = renderer({ failUpload: 2 });
  await expect(runEdit(failed)).rejects.toThrow('上传失败');
  expect(failed.requests).toHaveLength(0);
  const missing = renderer({ dropAttachments: true });
  await expect(runEdit(missing)).rejects.toThrow('参考图');
  expect(missing.requests).toHaveLength(1);
});
test('keeps the actual billed model for a verified edit without rewriting the requested version or retrying', async () => {
  const client = renderer({ billed: 'Seedream 5.5' });
  expect(await runEdit(client)).toMatchObject({ actualModel: 'Seedream 5.5', url: 'https://media.byteimg.com/original' });
  expect(client.requests).toHaveLength(1);
  expect(JSON.parse(client.requests[0].chat_ability.ability_param).ability_param.model).toBe('legacy-image');
  await expect(runEdit(renderer({ billed: 'Seedream 5.5', dropAttachments: true }))).rejects.toThrow('参考图');
  await expect(runEdit(renderer({ billed: 'unrelated' }))).rejects.toThrow('模型');
  await expect(desktop(() => generateMedia(renderer({ billed: 'Seedream 4.5' }), image, new AbortController().signal, async () => {})))
    .rejects.toThrow('模型');
});
test('never retries an uncertain submission', async () => {
  const client = renderer({ drop: true });
  await expect(desktop(() => generateMedia(client, image, new AbortController().signal, async () => {}))).rejects.toThrow('尚未确认');
  expect(client.requests).toHaveLength(1);
});
test('ignores links in text, partial images, video covers and replies to other questions', () => {
  const request = mediaRequest(image, mediaOptions([config('image')], 'image'));
  const reply = (id, content) => ({ user_type: 2, bot_reply_message_id: id, content_block: [{ content }] });
  const block = status => ({ creation_block: { creations: [{ type: 1, image: { status, image_ori: { url: 'wrong' } } }] } });
  const snapshot = { result: receipt, root: { message_id: receipt.runId, ext: { chat_ability: JSON.stringify(request.mediaAbility) } }, messages: [
    reply('different', block(2)), reply(receipt.runId, block(1)), reply(receipt.runId, { text_block: { text: 'https://media.byteimg.com/wrong' } }),
    reply(receipt.runId, { creation_block: { creations: [{ type: 2, video: { cover: 'wrong' } }] } }),
  ] };
  expect(mediaResult(snapshot, receipt, 'image', request)).toBeNull();
  expect(() => mediaResult(snapshot, { ...receipt, runId: 'other' }, 'image', request)).toThrow('不一致');
  snapshot.root.ext = { chat_ability: JSON.stringify({ ability_type: 17, ability_param: '{}' }) };
  expect(() => mediaResult(snapshot, receipt, 'image', request)).toThrow('模型或参数');
});
