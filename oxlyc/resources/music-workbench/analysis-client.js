const { buildAnalysisRequest, analysisResponseText } = require('./analysis-request')
const { extractJsonObject } = require('./analysis')
const { fetchAnalysisResponse } = require('./analysis-transport')
class MusicAnalysisError extends Error {
  constructor(stage, reason, diagnostic) { super(`${stage}失败：${reason}`); this.name = 'MusicAnalysisError'; this.diagnostic = diagnostic }
}
function responseDiagnostic(data, protocol) {
  const choice = data?.choices?.[0]
  const content = analysisResponseText(data, protocol)
  return { protocol, finishReason: choice?.finish_reason || data?.stop_reason || data?.status || 'unknown',
    incompleteReason: data?.incomplete_details?.reason, textCharacters: typeof content === 'string' ? content.length : 0,
    hasReasoning: Boolean(data?.musicReasoningObserved || choice?.message?.reasoning_content || data?.output?.some(item => item.type === 'reasoning')),
    refused: Boolean(choice?.message?.refusal || data?.output?.some(item => item.content?.some(part => part.type === 'refusal'))),
    outputTokens: data?.usage?.completion_tokens ?? data?.usage?.output_tokens }
}
// Bounded same-provider repair. Never log prompts, keys, or private response text.
async function requestMusicJson({ credentials, prompt, stage, signal, fetcher = fetch, validate = value => value, trace = [] }) {
  let correction = '', jsonMode = true
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (credentials.runText) {
      const started = Date.now()
      const record = { stage, attempt, status: 'requesting', requestedAt: new Date(started).toISOString(),
        source: credentials.selection?.source, model: credentials.model, execution: credentials.execution?.mode }
      trace.push(record)
      let result
      const notify = message => credentials.onProgress?.({ message: `${stage} · ${message} · 已等待 ${Math.floor((Date.now() - started) / 1000)} 秒` })
      let phase = '正在连接'
      const timer = setInterval(() => notify(phase), 1000); timer.unref?.()
      try {
        result = await credentials.runText(prompt + correction, { signal, onEvent: event => {
          if (event.type === 'content-delta') { record.firstTextMs ??= Date.now() - started; phase = '正在返回分析结果' }
          else if (event.type === 'runtime-status') { phase = event.label || '正在分析'; record.firstProgressMs ??= Date.now() - started }
          notify(phase)
        } })
        signal?.throwIfAborted()
        if (result.model) {
          record.model = credentials.model = result.model
          if (credentials.selection) credentials.selection = { ...credentials.selection, model: result.model }
        }
        record.elapsedMs = Date.now() - started
        record.outputTokens = result.usage?.completionTokens
      } catch (error) {
        record.status = signal?.aborted ? 'cancelled' : 'failed'; record.elapsedMs = Date.now() - started
        throw new MusicAnalysisError(stage, error.message, record)
      } finally { clearInterval(timer) }
      try {
        const parsed = extractJsonObject(result.text)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('需要 JSON 对象')
        const value = validate(parsed)
        record.status = 'completed'; return value
      } catch (error) {
        record.status = attempt === 1 ? 'retry' : 'failed'
        if (attempt === 2) throw new MusicAnalysisError(stage, `返回结构校验失败：${error.message}`, record)
        correction = '\n上次输出结构未通过校验。请只返回完整的指定 JSON 对象，包含全部必需字段，不要前言、推理过程或 Markdown。'
        continue
      }
    }
    const request = buildAnalysisRequest(credentials, prompt + correction, { maxTokens: attempt === 1 ? 12000 : 18000, jsonMode })
    let response, body, data
    try { ({ response, body, data } = await fetchAnalysisResponse(credentials, request, { stage, attempt, trace, signal, fetcher })) }
    catch (error) {
      throw new MusicAnalysisError(stage, error.message, error.diagnostic)
    }
    if (!response.ok) {
      if (credentials.nativeVendor) {
        let detail
        try { detail = JSON.parse(body)?.error?.message } catch { /* Keep the bounded HTTP fallback. */ }
        throw new MusicAnalysisError(stage, typeof detail === 'string' && detail.trim() ? detail.slice(0, 700)
          : `客户端接入返回 HTTP ${response.status}，请刷新连接状态。`, { stage, attempt, httpStatus: response.status })
      }
      if (attempt === 1 && [400, 422].includes(response.status) && /response_format|json_object/i.test(body)) {
        jsonMode = false; trace.push({ stage, attempt, status: 'retry', reason: 'provider-json-mode-unsupported' }); continue
      }
      const reasons = { 401: 'API 密钥无效。', 403: '账号没有权限。', 402: '账号余额或额度不足。', 429: '请求频率或额度受限，请稍后重试。' }
      throw new MusicAnalysisError(stage, reasons[response.status] || `服务返回 HTTP ${response.status}，请检查模型与接口协议。`, { stage, attempt, httpStatus: response.status })
    }
    const diagnostic = { stage, attempt, ...responseDiagnostic(data, credentials.protocol) }
    const truncated = diagnostic.finishReason === 'length' || diagnostic.finishReason === 'max_tokens' || diagnostic.incompleteReason === 'max_output_tokens'
    if (diagnostic.refused) throw new MusicAnalysisError(stage, '模型拒绝了本次输入，请调整配乐需求。', diagnostic)
    try {
      if (truncated) throw new Error('输出达到上限，未完成')
      const raw = extractJsonObject(analysisResponseText(data, credentials.protocol))
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('需要 JSON 对象')
      const result = validate(raw)
      trace.push({ ...diagnostic, status: 'completed' }); return result
    } catch {
      trace.push({ ...diagnostic, status: attempt === 1 ? 'retry' : 'failed' })
      if (attempt === 2) {
        const reason = truncated ? '模型输出达到上限，重试后仍未完成；请缩短片段或调整分析模型。'
          : diagnostic.textCharacters === 0 ? (diagnostic.hasReasoning ? '模型只有推理过程，没有最终正文；请检查该模型的推理与输出设置。' : '没有提取到回答正文，请检查接口协议和模型返回格式。')
            : '模型返回内容不符合本步骤的数据结构，已重试一次；请换用支持结构化输出的分析模型。'
        throw new MusicAnalysisError(stage, reason, diagnostic)
      }
      correction = '\n上次输出未通过本步骤结构校验。请重新完整返回指定 JSON 对象，包含所有必需字段；不要推理过程、前言、Markdown 或省略号。保持原始用户需求。'
    }
  }
}
module.exports = { requestMusicJson, responseDiagnostic, MusicAnalysisError }
