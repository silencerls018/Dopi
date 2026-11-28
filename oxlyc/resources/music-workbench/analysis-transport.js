// Progress contains timings and phases only. Never persist prompts, credentials,
// model reasoning or partial answers. Silence is an observation, not a failure.
const phaseLabels = { waiting: '等待模型响应', reasoning: '模型正在推理', responding: '正在接收答案',
  queued: '服务端排队中', retrying: '服务端正在重试', compacting: '正在整理上下文', 'preparing-tool': '正在处理工具' }
function transportFailure(error, signal, nativeVendor) {
  if (signal?.aborted) return { kind: signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled',
    reason: signal.reason?.name === 'TimeoutError' ? '调用方的等待时限已到。' : '已取消本次分析。' }
  if (error.transportKind) return { kind: error.transportKind, reason: error.message }
  const code = error?.cause?.code || error?.code
  if (['UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(code)) return { kind: 'transport-timeout', code,
    reason: '网络库结束了长时间无数据的连接，尚不能判断模型是否停止。未自动重发请求。' }
  return { kind: nativeVendor ? 'local-connection' : 'network', ...(typeof code === 'string' ? { code: code.slice(0, 80) } : {}),
    reason: nativeVendor ? '与主程序的连接已中断；尚不能据此判断远端模型状态。未自动重发请求。' : '分析服务连接失败或中断。未自动重发请求，请检查网络及服务状态。' }
}
function streamError(kind, message) { return Object.assign(new Error(message), { transportKind: kind }) }
function providerFailureKind(message) {
  if (/登录|授权|\b401\b/i.test(message)) return 'authentication'
  if (/额度|限制|\b429\b/i.test(message)) return 'quota-or-rate-limit'
  if (/超时|timeout/i.test(message)) return 'upstream-timeout'
  if (/网络|证书|无法连接|ECONN|ENOTFOUND/i.test(message)) return 'upstream-network'
  if (/提前退出|进程|会话已关闭/i.test(message)) return 'process-exit'
  return 'provider'
}

async function readNativeStream(response, record, notify) {
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let pending = '', content = '', finishReason, done = false, sawReasoning = false
  const accept = block => {
    const event = block.split('\n').find(line => line.startsWith('event:'))?.slice(6).trim()
    const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
    if (!data) return
    if (data === '[DONE]') { done = true; return }
    let frame
    try { frame = JSON.parse(data) } catch { throw streamError('invalid-envelope', '客户端返回了无效的数据帧。') }
    if (event === 'oxlyc-progress') {
      if (typeof frame.requestId === 'string') record.requestId = frame.requestId.slice(0, 100)
      if (phaseLabels[frame.phase]) record.phase = frame.phase
      for (const key of ['modelIdleMs', 'firstProgressMs', 'firstTextMs']) {
        if (Number.isFinite(frame[key]) && frame[key] >= 0) record[key] = frame[key]
      }
      if (frame.phase === 'reasoning') sawReasoning = true
      notify(); return
    }
    if (frame.error) {
      const message = String(frame.error.message || '客户端返回错误').slice(0, 700)
      throw streamError(providerFailureKind(message), message)
    }
    const choice = frame.choices?.[0], delta = choice?.delta
    if (delta?.reasoning_content) { sawReasoning = true; record.phase = 'reasoning'; notify() }
    if (typeof delta?.content === 'string' && delta.content) {
      content += delta.content; record.phase = 'responding'
      record.firstTextMs ??= Date.now() - Date.parse(record.requestedAt)
      notify()
    }
    if (choice?.finish_reason) finishReason = choice.finish_reason
    if (content.length > 2_000_000) throw streamError('invalid-envelope', '模型返回内容过大，已停止接收。')
  }
  try {
    while (!done) {
      const chunk = await reader.read()
      if (chunk.done) break
      record.lastReceivedAt = Date.now()
      pending = (pending + decoder.decode(chunk.value, { stream: true })).replace(/\r\n/g, '\n')
      let index
      while ((index = pending.indexOf('\n\n')) >= 0 && !done) {
        const block = pending.slice(0, index); pending = pending.slice(index + 2); accept(block)
      }
      if (pending.length > 2_000_000) throw streamError('invalid-envelope', '客户端数据帧过大。')
    }
    if (!done || !finishReason) throw streamError('stream-interrupted', '连接在答案完成前结束，结果不完整。未自动重发请求。')
    return { choices: [{ message: { content }, finish_reason: finishReason }], musicReasoningObserved: sawReasoning }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
}

async function fetchAnalysisResponse(credentials, request, { stage, attempt, trace, signal, fetcher }) {
  const started = Date.now()
  const record = { stage, attempt, status: 'requesting', requestedAt: new Date(started).toISOString(),
    source: credentials.nativeVendor || 'api', model: credentials.nativeModel || credentials.model, phase: 'waiting' }
  trace.push(record)
  let lastNotification = 0
  const notify = (force = false) => {
    const now = Date.now()
    if (!force && now - lastNotification < 1000) return
    lastNotification = now
    const seconds = Math.floor((now - started) / 1000)
    let detail = phaseLabels[record.phase] || phaseLabels.waiting
    if (record.streaming && now - (record.lastReceivedAt ?? started) > 15000) detail = '主程序连接暂无心跳，原因未确认；继续等待'
    else if (record.modelIdleMs >= 60000) detail = `主程序连接正常，模型已 ${Math.floor(record.modelIdleMs / 1000)} 秒暂无新进展；继续等待`
    credentials.onProgress?.({ message: `${stage} · ${detail} · 已等待 ${seconds} 秒`, phase: record.phase })
  }
  notify(true)
  // These intervals only update status; neither cancels nor replays a request.
  const monitor = setInterval(() => notify(true), 1000)
  monitor.unref?.()
  try {
    signal?.throwIfAborted()
    const response = await fetcher(credentials.endpoint, { ...request, signal })
    record.headersMs = Date.now() - started
    record.httpStatus = response.status
    if (!response.ok) {
      const body = await response.text()
      record.status = 'http-error'
      return { response, body }
    }
    record.streaming = response.headers?.get('content-type')?.includes('text/event-stream') === true
    let data
    if (record.streaming) data = await readNativeStream(response, record, notify)
    else {
      try { data = await response.json() }
      catch (error) {
        if (error instanceof SyntaxError) throw streamError('invalid-envelope', '接口没有返回 JSON 响应，请核对 API 地址与协议。')
        throw error
      }
    }
    record.status = 'received'
    return { response, data }
  } catch (error) {
    const failure = transportFailure(error, signal, credentials.nativeVendor)
    record.status = failure.kind === 'cancelled' ? 'cancelled' : 'failed'
    record.kind = failure.kind
    throw Object.assign(new Error(failure.reason), { diagnostic: { stage, attempt, protocol: credentials.protocol, ...failure } })
  } finally {
    clearInterval(monitor)
    record.elapsedMs = Date.now() - started
    if (record.lastReceivedAt) record.lastReceivedMs = record.lastReceivedAt - started
    delete record.lastReceivedAt
  }
}
module.exports = { fetchAnalysisResponse, transportFailure }
