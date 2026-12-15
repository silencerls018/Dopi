// Read the current model menu for each submission. Product ceilings cap an
// advertised input type, they don't grant a subscription or enable a type.
const fields = { image: 'maxReferences', video: 'maxVideoReferences', audio: 'maxAudioReferences' };
const times = { video: 'maxVideoSeconds', audio: 'maxAudioSeconds' };
const positive = n => Number.isFinite(n) && n > 0;
const parse = value => {
  try { return typeof value === 'string' ? JSON.parse(value) : value; } catch { return null; }
};

export function videoReferenceLimits(id, item, selectors) {
  const ceiling = id === 'seedance-2.5' ? { image: 30, video: 10, audio: 10 }
    : id === 'seedance-2.5-flash' ? { image: 10, video: 5, audio: 5 }
    : { image: 10, video: 3, audio: 3 };
  const result = {};
  const extra = parse(item.extra);
  const rules = selectors.flatMap(option => Array.isArray(option.model_input_rule) ? option.model_input_rule : []);
  if (!rules.length) {
    const legacy = parse(extra?.ref_media_info);
    if (legacy) {
      for (const type of Object.keys(fields)) {
        const max_count = legacy['max_ref_' + type + '_count'];
        const max_total_duration = legacy['max_ref_' + type + '_duration'];
        if (max_count != null || positive(max_total_duration)) rules.push({ type, max_count, max_total_duration });
      }
    } else if (extra?.ref_media_info == null && ['1', 1, true].includes(extra?.i2v_can_choose_ratio)) {
      // Older image-to-video menus do not specify a multiple-image allowance.
      return { maxReferences: 1 };
    }
  }
  const tighten = (key, value) => { result[key] = Math.min(result[key] ?? Infinity, value); };
  for (const rule of rules) {
    if (!rule) continue;
    const types = rule.type === 'mixed' && Array.isArray(rule.sub_type) ? rule.sub_type : [rule.type];
    const sharedDuration = types.includes('audio') && types.includes('video');
    for (const type of types) {
      if (!Object.hasOwn(fields, type)) continue;
      const value = rule.max_count ?? ceiling[type];
      tighten(fields[type], Number.isSafeInteger(value) && value > 0 ? Math.min(value, ceiling[type]) : 0);
      if (!sharedDuration && times[type] && positive(rule.max_total_duration)) tighten(times[type], rule.max_total_duration);
    }
    if (sharedDuration) {
      if (Number.isSafeInteger(rule.max_count) && rule.max_count > 0) tighten('maxMediaReferences', rule.max_count);
      if (positive(rule.max_total_duration)) tighten('maxMediaSeconds', rule.max_total_duration);
    }
    // Some account rules share a pool across image and clip slots. Recheck
    // their exact combination before any file is sent, even for old nodes.
    if (types.length > 1 && types.includes('image') && Number.isSafeInteger(rule.max_count) && rule.max_count > 0) {
      result.combinedLimits ??= [];
      result.combinedLimits.push({ types: Object.keys(fields).filter(type => types.includes(type)), max: rule.max_count });
    }
  }
  return result;
}

export function checkVideoReferences(model, { referenceImages = [], referenceVideos = [], referenceAudios = [] }) {
  function check(files, type, label) {
    const limit = model[fields[type]];
    if (files.length && !(Number.isSafeInteger(limit) && limit > 0))
      throw new Error('豆包当前模型未提供' + label + '，请重新验证连接或换个模型。');
    if (files.length > limit) throw new Error('当前豆包视频模型的' + label + '上限为 ' + limit + '。');
    if (type === 'image') return 0;
    const total = files.reduce((sum, file) => sum + file?.durationSeconds, 0);
    if (files.length && (!positive(total) || files.some(file => !positive(file?.durationSeconds))))
      throw new Error('无法确认' + label + '时长，未提交生成。');
    const maxSeconds = model[times[type]];
    if (positive(maxSeconds) && total > maxSeconds + 0.001) throw new Error(label + '总时长不能超过 ' + maxSeconds + ' 秒。');
    return total;
  }
  check(referenceImages, 'image', '参考图片');
  const videoSeconds = check(referenceVideos, 'video', '参考视频');
  const audioSeconds = check(referenceAudios, 'audio', '参考音频');
  if (referenceVideos.length + referenceAudios.length > model.maxMediaReferences)
    throw new Error('参考视频和音频合计不能超过 ' + model.maxMediaReferences + ' 个。');
  if (positive(model.maxMediaSeconds) && videoSeconds + audioSeconds > model.maxMediaSeconds + 0.001)
    throw new Error('参考视频和音频合计不能超过 ' + model.maxMediaSeconds + ' 秒。');
  const counts = { image: referenceImages.length, video: referenceVideos.length, audio: referenceAudios.length };
  for (const { types, max } of model.combinedLimits ?? []) {
    if (types.reduce((total, type) => total + counts[type], 0) > max)
      throw new Error('当前豆包模型所选参考素材合计不能超过 ' + max + ' 个。');
  }
  if (audioSeconds && !videoSeconds && !referenceImages.length && !/^seedance-2\.5(?:-flash)?$/.test(model.id))
    throw new Error('此豆包模型使用参考音频时还需添加图片或视频。');
}
