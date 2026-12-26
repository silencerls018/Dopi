import { describe, expect, it } from 'vitest'
import { elevenLabsHttpError } from '../../../../electron/catalog/elevenLabsErrors'
import { classifyGenerationError } from './generationRunController'

describe('classifyGenerationError — 已知分类', () => {
  it('keeps the exact refund receipt, without promising a completed refund or recommending resubmission', () => {
    const taskId = '20261224093503401402429'
    const raw = '生图服务异常，积分将会在2小时内返还，请稍后重新生成 (taskId=' + taskId + ', kind=text_to_image)'
    const report = classifyGenerationError(raw)
    expect(report).toMatchObject({ kind: 'credit-refund', primary: 'copy-receipt', secondary: 'copy-receipt', taskId, raw })
    expect(report.reason).toBe('生图服务异常')
    expect(report.hint).toMatch(/预计.*2 小时.*再次扣费.*积分明细.*客服/)
    expect(report.hint).not.toMatch(/已返还|已到账|充值/)
    expect(report.providerMessage).toBeUndefined()
  })
  it('respects the actual time estimate and never presents a local receipt as a provider ID', () => {
    const reason = "Error invoking remote method 'oxlyc:tasks:run': Error: 生成失败，积分将在 12 小时内退还，请稍后重试"
    for (const suffix of ['', ' (kind=text_to_image)', ' (taskId=libtv, kind=image_edit)', ' (taskId=libtv-node:i-123, kind=image_edit)', ' (taskId=canvas-image:abc, kind=image_edit)']) {
      const report = classifyGenerationError(reason + suffix)
      expect(report.hint).toContain('12 小时')
      expect(report.taskId).toBeUndefined()
    }
    for (const text of ['生成失败，积分已返还', '生成失败，积分将会在2小时内返还失败', '生成失败，积分不会在2小时内返还', '余额不足，请充值']) {
      expect(classifyGenerationError(text).kind).not.toBe('credit-refund')
    }
  })
  it('ignores HTTP-looking digits inside task IDs while retaining real status codes', () => {
    const suffix = ' (taskId=20261224093503401402429, kind=text_to_image)'
    expect(classifyGenerationError('任务失败' + suffix).kind).toBe('unknown')
    expect(classifyGenerationError('HTTP 429' + suffix).kind).toBe('quota')
    expect(classifyGenerationError('HTTP 401' + suffix).kind).toBe('auth')
  })
  it('keeps the original ElevenLabs 400 for support without guessing a phase or recommending resubmission', () => {
    const raw = "Error invoking remote method 'oxlyc:tasks:run': Error: ElevenLabs HTTP 400：服务端处理失败，请到官网核对任务状态。"
    const report = classifyGenerationError(raw, 'reference_music')
    expect(report.raw).toBe(raw)
    expect(report.reason).toBe('ElevenLabs 拒绝了请求')
    expect(report.hint).toContain('请求记录')
    expect(report.kind).toBe('input')
    expect(report.providerMessage).toBeUndefined()
    expect(report.primary).toBe(report.secondary)
    expect(report.helpLink?.href).toBe('https://elevenlabs.io/app/developers/request-log')
    expect(classifyGenerationError('Other service HTTP 400：[music_upload] 失败').helpLink).toBeUndefined()
  })
  it.each(['400', '422'])('uses the recorded ElevenLabs stage for HTTP %s and ignores digits inside request IDs', status => {
    const prefix = 'ElevenLabs HTTP ' + status
    const upload = classifyGenerationError(elevenLabsHttpError(Number(status), { detail: { message: 'Bad request' } }, [], {
      stage: 'music_upload', requestId: '40140242940140242940140242940140',
    }), 'music')
    expect(upload.kind).toBe('asset-upload-failed')
    expect(upload.reason).toContain('上传')
    expect(upload.hint).toContain('尚未开始生成')
    expect(upload.providerMessage).toBe('Bad request')
    expect(upload.primary).not.toBe('retry')
    expect(upload.secondary).not.toBe('retry')
    const generation = classifyGenerationError(elevenLabsHttpError(Number(status), { detail: { code: 'invalid_parameters' } }, [], {
      stage: 'music_generate', requestId: null,
    }), 'speech')
    expect(generation.kind).toBe('input')
    expect(generation.reason).toContain('音乐生成')
    expect(generation.hint).toMatch(/编曲参数.*音频选区/)
    const unmarked = classifyGenerationError(prefix + '：参数被拒。 官方原因：[music_upload] https://example.org Request ID: 4014')
    expect(unmarked.reason).toBe('ElevenLabs 拒绝了请求')
    expect(unmarked.helpLink?.href).toBe('https://elevenlabs.io/app/developers/request-log')
  })
  it.each([
    ['music_copyright_violation', 'content-policy', '版权'],
    ['bad_composition_plan', 'input', '编曲方案'],
    ['bad_prompt', 'input', '提示词'],
    ['invalid_audio_format', 'input', '音频文件'],
    ['invalid_audio', 'input', '音频文件'],
    ['audio_too_long', 'input', '时长超出'],
    ['audio_too_short', 'input', '时长不足'],
    ['request_too_large', 'input', '大小限制'],
    ['insufficient_permissions', 'auth', '权限'],
    ['quota_exceeded', 'balance', '额度'],
  ])('prioritizes the explicit ElevenLabs error code %s over a general 400', (code, kind, reason) => {
    const report = classifyGenerationError('ElevenLabs HTTP 400（' + code + '）：[music_upload] 请求未通过检查。')
    expect(report.kind).toBe(kind)
    expect(report.reason).toContain(reason)
    expect(report.secondary).not.toBe('retry')
    if (kind === 'content-policy') {
      expect(report.hint).toContain('有权使用')
      expect(report.hint).not.toMatch(/裁|剪|重试/)
    }
  })
  it('keeps legacy music copyright and explicit permission diagnoses on a 400 response', () => {
    expect(classifyGenerationError('ElevenLabs HTTP 400：版权检查未通过，被拒绝的音乐上传仍可能收费。').kind).toBe('content-policy')
    const permission = classifyGenerationError('ElevenLabs HTTP 400：[music_upload] 当前密钥缺少 Music 权限（music_generation）。')
    expect(permission.hint).toContain('Music')
    expect(permission.helpLink?.href).toContain('/developers/api-keys')
  })
  it('distinguishes ElevenLabs permissions, usage and legacy errors without overclaiming', () => {
    const prefix = "Error invoking remote method 'oxlyc:tasks:run': Error: ElevenLabs HTTP 401"
    const legacy = classifyGenerationError(prefix + '：请求未获授权，请检查当前密钥是否有效及该操作所需权限。', 'speech')
    expect(legacy.reason).toContain('未授权')
    expect(legacy.hint).toContain('Text to Speech')
    expect(legacy.reason).not.toMatch(/无效|缺少/)
    expect(legacy.helpLink?.href).toBe('https://elevenlabs.io/app/developers/request-log')
    expect(legacy.providerMessage).toBeUndefined()
    const scope = classifyGenerationError(prefix + '（unauthorized）：当前密钥缺少 Text to Speech 权限（text_to_speech）。', 'conversion')
    expect(scope.hint).toContain('Text to Speech')
    expect(scope.helpLink?.href).toBe('https://elevenlabs.io/app/developers/api-keys')
    expect(classifyGenerationError(prefix + '：额度不足。').kind).toBe('balance')
    expect(classifyGenerationError(prefix + '（insufficient_credits）：额度不足。').helpLink?.href).toContain('/subscription/api')
    expect(classifyGenerationError(prefix + '（invalid_api_key）：API Key 无效。').reason).toContain('密钥无效')
    expect(classifyGenerationError(prefix + '（subscription_required）：此功能需要付费套餐。').kind).toBe('account-gate')
    expect(classifyGenerationError(prefix + '（unauthorized）：请求未获授权。 官方原因：Access denied Request ID: abc').providerMessage).toBe('Access denied')
    expect(classifyGenerationError('Other provider HTTP 401', 'speech').helpLink).toBeUndefined()
  })
  it('explains RunningHub 1001 as endpoint configuration, not ratio/size or a blind retry', () => {
    const structured = { vendorKey: 'runninghub', logicalCode: 1001, category: 'input', retryable: false,
      upstreamMsg: 'Invalid URL, please check your link | 请求链接无效，请检查您的调用链接' }
    const r = classifyGenerationError(`OXLYC_VENDOR_ERR_B64::${Buffer.from(JSON.stringify(structured)).toString('base64')}:: Provider request failed`)
    expect(r.kind).toBe('endpoint-config')
    expect(r.reason).toBe('模型调用地址不正确')
    expect(r.primary).toBe('open-model-access')
    expect(r.hint).not.toMatch(/尺寸|比例/)
    expect(classifyGenerationError('Invalid URL, please check your link').kind).toBe('endpoint-config')
  })
  it('does not encourage a blind retry when native output ignores selected parameters', () => {
    const report = classifyGenerationError('原生输出为 1264x848，与所选分辨率 1536x1024 不一致；已保留原始结果，请勿重复提交。');
    expect(report.kind).toBe('native-parameters'); expect(report.primary).toBe('switch-model');
    expect(report.hint).toContain('重新生成可能再次消耗额度');
    expect(report.providerMessage).toContain('1264x848');
  });
  it.each([
    '6home 无法读取参考图，请重新关联有效图片后再生成。',
    '6home 参考图文件为空或不可读，请重新关联有效图片后再生成。',
    "Error invoking remote method 'oxlyc:tasks:run': Error: 6home 图生图缺少底图，尚未提交生成。",
    '图生图缺少参考图：这次请求里没有任何图片可以发给模型。',
    '站位图缺少底图，请在参考图槽中选择图片。',
    '指定前镜的已交付站位图已经变化或不可用，请重新确认底图。',
    '采用的站位图来源不存在，请重新选择底图。',
    '无法解码并合成前镜站位图的白底，请检查参考图后重试。',
  ])('directs a missing or unreadable image back to its reference slot (%s)', message => {
    const report=classifyGenerationError(message)
    expect(report.kind).toBe('reference-image-unavailable')
    expect(report.providerMessage).toBeUndefined()
    expect(report.raw).toContain(message)
    expect(report.hint).toContain('参考图槽重新选择')
    expect(report.hint).not.toMatch(/额度|余额|充值/)
  })
  it('keeps the provider billing diagnosis on an actual rejection and avoids guessing it for unknown failures', () => {
    expect(classifyGenerationError('6home 参考图上传失败（HTTP 402），尚未提交生成。').kind).toBe('balance')
    expect(classifyGenerationError('服务暂时未返回其他错误信息').hint).not.toMatch(/余额|额度|充值/)
  })
  it('API Key 无效', () => {
    const r = classifyGenerationError('Error: 401 Unauthorized — invalid api key')
    expect(r.reason).toBe('API Key 无效')
    expect(r.hint).toMatch(/API Key/)
  })

  it.each([200, 401])('routes a rejected 6home upload to account sign-in (HTTP %i)', status => {
    const report = classifyGenerationError(`Error invoking remote method 'oxlyc:tasks:run': Error: 6home 第 2 张参考图上传失败（HTTP ${status}）。请重新登录 6home 后再试。`)
    expect(report.reason).toBe('6home 需要重新登录')
    expect(report.primary).toBe('open-model-access')
    expect(report.providerMessage).toContain('第 2 张参考图')
  })

  it('配额或限流', () => {
    const r = classifyGenerationError('429 Too Many Requests: rate limit exceeded')
    expect(r.reason).toBe('配额或限流')
  })

  it('网络超时', () => {
    const r = classifyGenerationError('request failed: ETIMEDOUT')
    expect(r.reason).toBe('网络超时')
  })

  // 2026-08-10 用户真机：角色助手文本调用直接抛 `TypeError: fetch failed`，
  // 以前落进 unknown「服务商临时故障/额度问题」，其实是本地到服务商的网络/代理断了。
  it('fetch failed → 网络超时（不甩锅服务商额度）', () => {
    const r = classifyGenerationError("TypeError: fetch failed")
    expect(r.kind).toBe('network')
    expect(r.reason).toBe('网络超时')
    expect(r.hint).toMatch(/网络/)
    expect(r.hint).not.toMatch(/额度/)
  })

  it('failed to fetch → 网络超时', () => {
    const r = classifyGenerationError("Error invoking remote method 'oxlyc:tasks:run': Error: failed to fetch")
    expect(r.kind).toBe('network')
  })

  it('ECONNREFUSED → 网络超时', () => {
    const r = classifyGenerationError('fetch failed: getaddrinfo ENOTFOUND api.example.com')
    expect(r.kind).toBe('network')
  })

  it('余额不足（中文）与限流区分开', () => {
    const r = classifyGenerationError('Provider request failed (code 402) at kie: 余额不足，请充值')
    expect(r.reason).toBe('余额不足')
    expect(r.hint).toMatch(/充值/)
  })

  it('余额不足（英文 balance）', () => {
    const r = classifyGenerationError('insufficient balance to perform this request')
    expect(r.reason).toBe('余额不足')
  })

  it('OpenAI insufficient_quota 仍归配额（不误判余额）', () => {
    const r = classifyGenerationError('You exceeded your current quota: insufficient_quota')
    expect(r.reason).toBe('配额或限流')
  })

  it('轮询超时归「生成超时」而非「网络超时」', () => {
    const r = classifyGenerationError('模型任务轮询超时: task-abc123')
    expect(r.reason).toBe('生成超时')
    expect(r.hint).not.toMatch(/网络/)
  })

  it('输出截断(agent length 签名)不落 unknown 的「稍等重试」误导(2026-07-15 拆镜头事故)', () => {
    const r = classifyGenerationError('模型「Mimo v2.5」这一轮达到了输出长度上限，内容被截断，没能完整返回。')
    expect(r.reason).toBe('输出超长被截断')
    expect(r.hint).toMatch(/分段|减少镜头|输出上限/)
    expect(r.hint).not.toMatch(/临时故障|稍等重试/)
  })

  it('模型未开通(火山 404,真实 structured IPC 形态):不当成「服务商临时故障」,指向控制台开通', () => {
    const upstreamMsg =
      'Your account 2126482930 has not activated the model doubao-seedream-4-5-251128. Please activate the model service in the Ark Console.'
    const message =
      "Error invoking remote method 'oxlyc:tasks:run': Error: OXLYC_VENDOR_ERR_B64::" +
      Buffer.from(JSON.stringify({ category: 'unknown', httpStatus: 404, upstreamMsg, vendorKey: 'volcengine' }), 'utf8').toString('base64') +
      ":: Provider request failed (HTTP 404) at volcengine POST https://ark.cn-beijing.volces.com/api/v3/images/generations: " + upstreamMsg
    const r = classifyGenerationError(message)
    expect(r.reason).toBe('模型未开通')
    expect(r.hint).toMatch(/开通/)
    expect(r.hint).not.toMatch(/临时故障/)
    expect(r.providerMessage).toMatch(/has not activated/)
  })

  it('模型未开通(无 structured 的纯文本兜底)也能识别 reason', () => {
    const r = classifyGenerationError(
      'Provider request failed (HTTP 404) at volcengine POST https://x: 该模型未开通,请到 Ark 控制台开通管理激活',
    )
    expect(r.reason).toBe('模型未开通')
  })

  it('模型未开通即便上游标 403(被状态码派生成 auth):文本判定压过,不误导查密钥', () => {
    const raw = classifyGenerationError(
      "OXLYC_VENDOR_ERR_B64::" +
        Buffer.from(JSON.stringify({ category: 'auth', upstreamMsg: '该模型未开通,请到控制台开通管理激活该模型' }), 'utf8').toString('base64') +
        ":: Provider request failed (HTTP 403) at volcengine POST https://x: 该模型未开通,请到控制台开通管理激活该模型",
    )
    expect(raw.reason).toBe('模型未开通')
    expect(raw.hint).not.toMatch(/API Key/)
  })

  it('账号档位闸·即梦非会员 → 账号权限不足(不吞进 unknown「生成失败」)', () => {
    const r = classifyGenerationError('当前即梦账号不是高级会员，无法生成。即梦免费试用已于 2026-05-01 结束——请在即梦开通会员后重试。')
    expect(r.reason).toBe('账号权限不足')
    expect(r.hint).toMatch(/会员|企业|授权/)
  })

  it('RunningHub 1014 explains the required key type and does not recommend retrying', () => {
    const message =
      "OXLYC_VENDOR_ERR_B64::" +
      Buffer.from(JSON.stringify({ category: 'input', upstreamMsg: '标准模型API仅限企业级-共享API Key调用|Access Denied: Standard Model API is restricted to Enterprise-Shared API Keys only.', vendorKey: 'runninghub' }), 'utf8').toString('base64') +
      ":: Provider request failed (code 1014) at runninghub POST https://x: 标准模型API仅限企业级-共享API Key调用"
    const r = classifyGenerationError(message)
    expect(r.reason).toBe('当前 Key 不支持标准模型')
    expect(r.reason).not.toBe('参数不被接受')
    expect(r.providerMessage).toMatch(/企业级|Enterprise/)
    expect(r.primary).toBe('open-model-access')
    expect(r.secondary).toBe('switch-model')
    expect(r.hint).toContain('更换 Key')
  })

  it('账号档位闸·即梦首次需网页端授权 → 账号权限不足', () => {
    const r = classifyGenerationError('即梦该模型首次使用需先在网页端完成一次性内容安全授权。请打开 jimeng.jianying.com 完成授权后重试。')
    expect(r.reason).toBe('账号权限不足')
  })

  it('普通参数错不被误判成账号档位闸', () => {
    const r = classifyGenerationError('invalid param: duration out of range')
    expect(r.reason).not.toBe('账号权限不足')
  })

  it('RunningHub 605/1620 余额错误 → 余额不足(不误导成「服务商故障/参数错」)', () => {
    const mk = (code: number, msg: string, cat: string) =>
      "OXLYC_VENDOR_ERR_B64::" +
      Buffer.from(JSON.stringify({ category: cat, upstreamMsg: msg, vendorKey: 'runninghub' }), 'utf8').toString('base64') +
      `:: Provider request failed (code ${code}) at runninghub POST https://x: ${msg}`
    const r605 = classifyGenerationError(mk(605, '您的账户余额不足，请充值。', 'server'))
    expect(r605.reason).toBe('余额不足')
    const r1620 = classifyGenerationError(mk(1620, '当前钱包剩余金额仅为活动会员下发金额，该类型金额不支持 API 调用，请充值。', 'input'))
    expect(r1620.reason).toBe('余额不足')
  })

  // 2026-07-31 用户真机：中转代理火山方舟 Seedance 2.0，图生视频首帧被输入审核拒收。
  // 审核拒绝走 HTTP 400 → categorizeVendorFailure 派生 input → 卡片说「参数不被接受·检查比例/
  // 尺寸」+ 红色「重试」。三处全错：不是参数问题、改比例救不了、同图同模型重试是确定性再撞。
  const ARK_IMAGE_BLOCKED_UPSTREAM =
    '{"error":{"code":"InputImageSensitiveContentDetected.PrivacyInformation","message":"The request failed because the input image \'content[1]\' may contain real person. Request id: 0217854745934891b8c9f69a83502ac57f9e97e4a3cfb74b86bb8","param":"content[1]","type":"BadRequest"}}'

  it('参考图被内容安全挡下(方舟 400,真实 structured IPC 形态):不当成「参数不被接受」,也不给「重试」', () => {
    const message =
      "Error invoking remote method 'oxlyc:tasks:run': Error: OXLYC_VENDOR_ERR_B64::" +
      Buffer.from(
        JSON.stringify({
          category: 'input',
          httpStatus: 400,
          upstreamMsg: ARK_IMAGE_BLOCKED_UPSTREAM,
          vendorKey: 'sd-dawnloadai-com',
        }),
        'utf8',
      ).toString('base64') +
      ':: Provider request failed (HTTP 400) at sd-dawnloadai-com POST https://sd.dawnloadai.com:8443/api/v3/contents/generations/tasks: ' +
      ARK_IMAGE_BLOCKED_UPSTREAM
    const r = classifyGenerationError(message)
    expect(r.kind).toBe('input-image-blocked')
    expect(r.reason).toBe('参考图被内容安全挡了')
    expect(r.reason).not.toBe('参数不被接受')
    expect(r.hint).not.toMatch(/比例|尺寸/)
    expect(r.hint).toMatch(/换一张参考图/)
    // 确定性失败：主按钮不能是「重试」（那是让用户对着同一个分类器死磕）。
    expect(r.primary).toBe('switch-model')
    // 「服务商原话」只给人话那一句，不把 JSON 信封（code/param/type）整坨甩用户脸上；
    // 完整报文仍在技术详情（raw）里。
    expect(r.providerMessage).toMatch(/^The request failed because the input image/)
    expect(r.providerMessage).not.toMatch(/"code"|BadRequest/)
    expect(r.raw).toMatch(/BadRequest/)
  })

  it('参考图被内容安全挡下(无 structured 的纯文本兜底)也能识别', () => {
    const r = classifyGenerationError(
      `Provider request failed (HTTP 400) at relay POST https://x: ${ARK_IMAGE_BLOCKED_UPSTREAM}`,
    )
    expect(r.kind).toBe('input-image-blocked')
  })

  it('提示词被审核拦(InputText…)仍归「提示词被拦截」,不和参考图混为一谈', () => {
    const r = classifyGenerationError(
      'Provider request failed (HTTP 400) at relay POST https://x: {"error":{"code":"InputTextSensitiveContentDetected","message":"blocked"}}',
    )
    expect(r.kind).toBe('content-policy')
    expect(r.reason).toBe('提示词被拦截')
  })

  it('普通 400 参数错不被误判成内容安全拦截', () => {
    const message =
      'OXLYC_VENDOR_ERR_B64::' +
      Buffer.from(JSON.stringify({ category: 'input', httpStatus: 400, upstreamMsg: 'invalid ratio: 21:9 not supported' }), 'utf8').toString('base64') +
      ':: Provider request failed (HTTP 400) at x POST https://x: invalid ratio'
    const r = classifyGenerationError(message)
    expect(r.kind).toBe('input')
    expect(r.reason).toBe('参数不被接受')
  })

  // 2026-07-31 用户真机（同一轮）：本机图 → 免费匿名图床两个全挂 → 整条链断。
  // 旧行为落 unknown：「可能是服务商临时故障或额度问题」——甩锅给一个根本没被请求到的服务商。
  it('免配置图床全挂 → 说清「失败在我们这侧」,不甩锅服务商额度', () => {
    const r = classifyGenerationError(
      "Error invoking remote method 'oxlyc:tasks:run': Error: 所有免配置上传 host 都失败：litterbox.catbox.moe: 素材上传失败(HTTP 500): (无详情)；tmpfiles.org: fetch failed",
    )
    expect(r.kind).toBe('asset-upload-failed')
    expect(r.reason).toBe('参考图没能送到服务商')
    expect(r.hint).not.toMatch(/额度问题/)
    // 2026-08-01 实测：tmpfiles.org 在国内直连是 000（连不上），走代理才 405。所以
    // 「fetch failed」压倒性地是网络/代理没覆盖到这两个境外 host，而不是它们真挂了。
    // 文案必须先指向代理，否则用户对着一个网络问题去「稍后重试」，永远重试不好。
    expect(r.hint).toMatch(/代理/)
    expect(r.hint).toMatch(/境外/)
    // 哪个图床怎么挂的仍要看得见（排查线索不能丢）。
    expect(r.providerMessage).toMatch(/litterbox/)
  })

  it('未识别错误的首行不再顶着 Electron IPC 包装前缀（对用户零信息）', () => {
    const r = classifyGenerationError(
      "Error invoking remote method 'oxlyc:tasks:run': Error: 上游返回了一个我们没见过的形状",
    )
    expect(r.reason).toBe('上游返回了一个我们没见过的形状')
    expect(r.reason).not.toMatch(/invoking remote method/)
    // raw 保留原样：技术详情折叠区还得能看到完整链路。
    expect(r.raw).toMatch(/invoking remote method/)
  })

  it('剪贴板网页媒体下载失败时优先提示下载到本地', () => {
    const r = classifyGenerationError('网页媒体下载失败：该站点可能禁止跨域请求或开启防盗链。请先下载到本地，再复制或拖入画布。')
    expect(r.reason).toBe('网页媒体下载失败')
    expect(r.hint).toMatch(/下载到本地/)
    expect(r.hint).toMatch(/防盗链/)
  })
})

describe('classifyGenerationError — 未识别兜底（方案 B 改进）', () => {
  it('从 JSON error.message 抠可读首行当 reason，并给兜底 hint', () => {
    const raw = JSON.stringify({ error: { message: 'model is overloaded, try again' } })
    const r = classifyGenerationError(raw)
    expect(r.reason).toBe('model is overloaded, try again')
    expect(r.hint).not.toBe('')
    expect(r.raw).toBe(raw)
  })

  it('从顶层 message 抠', () => {
    const r = classifyGenerationError(JSON.stringify({ message: 'something odd happened' }))
    expect(r.reason).toBe('something odd happened')
  })

  it('纯文本取第一行非空并截断', () => {
    const r = classifyGenerationError('\n  weird provider failure line one  \nstack frame 2\nstack frame 3')
    expect(r.reason).toBe('weird provider failure line one')
  })

  it('超长首行截断到 100 字带省略号', () => {
    const long = 'x'.repeat(300)
    const r = classifyGenerationError(long)
    expect(r.reason.length).toBeLessThanOrEqual(100)
    expect(r.reason.endsWith('…')).toBe(true)
  })

  it('空 raw 退回「生成失败」但仍带兜底 hint', () => {
    const r = classifyGenerationError('')
    expect(r.reason).toBe('生成失败')
    expect(r.hint).not.toBe('')
  })
})

describe('structured 路径(S4-2:VendorRequestError 经 IPC 标记穿透)', () => {
  const encode = (structured: Record<string, unknown>, tail = 'Provider request failed (code 402) at kie POST https://x: 余额不足') =>
    `Error invoking remote method 'oxlyc:tasks:run': Error: OXLYC_VENDOR_ERR_B64::${Buffer.from(JSON.stringify(structured), 'utf8').toString('base64')}:: ${tail}`

  it('balance 类别直读 structured,不靠正则;raw 剥掉标记段', () => {
    const r = classifyGenerationError(encode({ category: 'balance', upstreamMsg: '余额不足', vendorKey: 'kie' }))
    expect(r.reason).toBe('余额不足')
    expect(r.raw).not.toContain('OXLYC_VENDOR_ERR_B64')
    expect(r.raw).toContain('余额不足')
  })

  it('中文 upstreamMsg 的 base64 roundtrip 不乱码', () => {
    // tail 不能用默认（默认含「余额不足」会触发 balance 文案判定）——本例测 quota，给 quota 语义的 tail。
    const r = classifyGenerationError(encode({ category: 'quota', upstreamMsg: '触发限流·稍后再试' }, 'Provider request failed (code 429) at kie POST https://x: rate limited'))
    expect(r.reason).toBe('配额或限流')
  })

  it('未知类别退回 legacy 正则路径', () => {
    const r = classifyGenerationError(encode({ category: 'weird-new-thing' }, 'something 401 unauthorized'))
    expect(r.reason).toBe('API Key 无效')
  })
})

describe('providerMessage —— 服务商真实原话提到可见区（别埋进折叠的技术详情）', () => {
  const encode = (structured: Record<string, unknown>, tail = 'Provider request failed (code 429) at dm-fox: x') =>
    `Error: OXLYC_VENDOR_ERR_B64::${Buffer.from(JSON.stringify(structured), 'utf8').toString('base64')}:: ${tail}`

  it('structured: 分类标题通用，但服务商原话单独可见', () => {
    const r = classifyGenerationError(encode({ category: 'quota', upstreamMsg: '官方算力限制，请等待一段时间后再进行使用' }))
    expect(r.reason).toBe('配额或限流') // 标题仍是"哪一类"
    expect(r.providerMessage).toBe('官方算力限制，请等待一段时间后再进行使用') // 真实原因可见
  })

  it('structured: 原话与分类标题重复时不冗余显示', () => {
    const r = classifyGenerationError(encode({ category: 'balance', upstreamMsg: '余额不足' }))
    expect(r.reason).toBe('余额不足')
    expect(r.providerMessage).toBeUndefined()
  })

  it('structured: 占位「(no detail from provider)」不显示', () => {
    const r = classifyGenerationError(encode({ category: 'server', upstreamMsg: '(no detail from provider)' }))
    expect(r.providerMessage).toBeUndefined()
  })

  it('legacy: 从 raw 抠出的可读原话也提到可见区', () => {
    const r = classifyGenerationError('429 rate limit: 当前模型排队人数过多，请稍后再试')
    expect(r.reason).toBe('配额或限流')
    expect(r.providerMessage).toMatch(/排队人数过多/)
  })

  it('unknown 兜底: reason 本身就是原话，不重复给 providerMessage', () => {
    const r = classifyGenerationError(JSON.stringify({ message: 'something odd happened' }))
    expect(r.reason).toBe('something odd happened')
    expect(r.providerMessage).toBeUndefined()
  })
})

describe('即梦 CLI 错误不被误吞成「模型未开通/火山 Ark 指引」（2026-07-06 真机走查抓出）', () => {
  it('即梦静默兜底文案（含「开通即梦会员」「该模型首次使用」）→ 账号权限不足，非模型未开通', () => {
    const msg = '即梦生成被拒，但 CLI 未返回任何原因（exit=1）。常见原因：① 当前即梦账号不是高级会员（免费试用 2026-05-01 已结束，需开通即梦会员）；② model_version / resolution 等参数组合不被当前模型支持；③ 该模型首次使用需先在 jimeng.jianying.com 网页端授权一次；④ 即梦服务端临时异常。'
    const report = classifyGenerationError(msg)
    expect(report.reason).toBe('账号权限不足')
    expect(report.reason).not.toBe('模型未开通')
  })
  it('火山方舟真·未开通文案仍归「模型未开通」（不被调序误伤）', () => {
    const report = classifyGenerationError('The account has not activated the model service: doubao-seedream')
    expect(report.reason).toBe('模型未开通')
  })
  it('即梦登录态失效文案 → 账号权限不足桶（原话可见）', () => {
    const report = classifyGenerationError('即梦登录态失效或未登录：请到「模型接入 · 即梦会员」卡重新登录（或终端运行 dreamina login），完成后重试。')
    expect(report.reason).not.toBe('模型未开通')
  })
})

describe('上游「模型不存在」不再退化成一句 taskId（2026-07-30 用户真机 Imagen 4 报错）', () => {
  // 用户看到的整条：「模型任务执行失败 (taskId=task_01KYQJG…, kind=text_to_image)」——上游真原因
  // （Google 404 Requested entity was not found）被 profile 声明却无人读的 error_message 吞了。
  // 修复后 describeTaskFailure 拿到的是真原话；这里锁的是拿到之后的分类不能再误导。
  const REAL_UPSTREAM = 'Requested entity was not found. (taskId=task_01KYRKKK35KCAASMFC7ND2PR6P, kind=text_to_image)'

  it('主动作 = 换个模型（不是重试）——重试必再撞同一堵墙', () => {
    const report = classifyGenerationError(REAL_UPSTREAM)
    expect(report.reason).toBe('这个模型服务商这边取不到')
    expect(report.primary).toBe('switch-model')
    // 重试降为次动作：不堵死用户，但也不许在建议文案里假装它有用。
    expect(report.secondary).toBe('retry')
    expect(report.hint).not.toMatch(/稍等|稍后再试/)
  })

  it('不误判成「模型未配置」（本地没配）或「模型未开通」（去控制台开）——动作完全不同', () => {
    const report = classifyGenerationError(REAL_UPSTREAM)
    expect(report.reason).not.toBe('模型未配置')
    expect(report.reason).not.toBe('模型未开通')
  })

  it('短语取窄：素材/项目一类的 404 不被误吞', () => {
    expect(classifyGenerationError('下载素材失败：404 Not Found').reason).not.toBe('这个模型服务商这边取不到')
    expect(classifyGenerationError('项目不存在或已被删除').reason).not.toBe('这个模型服务商这边取不到')
  })
})

describe('每类错误都说得出「该干嘛」（2026-07-30 拍板：主按钮按错误类型走）', () => {
  it('确定性失败不给重试当主按钮——那是骗用户', () => {
    // 上游没这个模型 / 已下线 → 换模型；密钥·开通·分组·档位 → 去模型接入。
    expect(classifyGenerationError('Model is retired: imagen-4.0-apimart').primary).toBe('switch-model')
    expect(classifyGenerationError('401 unauthorized: bad api key').primary).toBe('open-model-access')
    expect(classifyGenerationError('The account has not activated the model service: x').primary).toBe(
      'open-model-access',
    )
    expect(classifyGenerationError('Image generation is not enabled for this group').primary).toBe('open-model-access')
    expect(classifyGenerationError('账户余额不足，请充值').primary).toBe('open-model-access')
  })

  it('偶发失败仍给重试当主按钮（不是一刀切换模型）', () => {
    expect(classifyGenerationError('ETIMEDOUT while connecting').primary).toBe('retry')
    expect(classifyGenerationError('429 rate limit').primary).toBe('retry')
    expect(classifyGenerationError('某种没见过的报错').primary).toBe('retry')
  })

  it('次动作恒为「另一个可能有用的」，且不与主动作重复', () => {
    for (const message of ['Model is retired: x', '401 unauthorized', 'ETIMEDOUT', '没见过的错']) {
      const report = classifyGenerationError(message)
      expect(report.secondary).not.toBe(report.primary)
    }
    // 主 = 重试 → 次给换模型（等不及就换一家）。
    expect(classifyGenerationError('ETIMEDOUT').secondary).toBe('switch-model')
  })
})

describe('模型已下线 ≠ 模型被停用（删模型不能变成坑换坑）', () => {
  it('退役签名 → 中文人话 + 换个模型，不是英文技术原话', () => {
    const report = classifyGenerationError('Model is retired: imagen-4.0-apimart')
    expect(report.reason).toBe('这个模型已经下线了')
    expect(report.primary).toBe('switch-model')
    expect(report.hint).not.toMatch(/稍等|稍后再试/)
  })

  it('「被停用」仍归模型未配置 → 去模型接入（记录还在，那儿能开回来）', () => {
    const report = classifyGenerationError('Model is not enabled: some-model')
    expect(report.reason).not.toBe('这个模型已经下线了')
    expect(report.primary).toBe('open-model-access')
  })
})
