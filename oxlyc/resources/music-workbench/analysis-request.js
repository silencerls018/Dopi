// The inherited text API may use Chat Completions, Anthropic Messages, or Responses.
function buildAnalysisRequest(credentials, prompt, { maxTokens = 12000, jsonMode = true } = {}) {
  const nativeStream = credentials.nativeVendor === 'workbuddy-agent'
  const system = '你是电影音乐分析智能体。严格执行用户消息中的全部 Skill，只输出合法 JSON。'
  const headers = { 'Content-Type': 'application/json' }
  let body
  if (credentials.protocol === 'anthropic') {
    headers['x-api-key'] = credentials.apiKey
    headers['anthropic-version'] = '2023-06-01'
    body = { model: credentials.model, system, messages: [{ role: 'user', content: prompt }], max_tokens: maxTokens, stream: false }
  } else {
    headers.Authorization = `Bearer ${credentials.apiKey}`
    body = credentials.protocol === 'openai-responses'
      ? { model: credentials.model, instructions: system, input: prompt, max_output_tokens: maxTokens, stream: false }
      : {
          model: credentials.model,
          ...(credentials.nativeModel ? { oxlyc_model: credentials.nativeModel } : {}),
          ...(credentials.nativeReasoningEffort ? { reasoning_effort: credentials.nativeReasoningEffort } : {}),
          messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
          ...(jsonMode ? { response_format: { type: 'json_object' } } : {}), max_tokens: maxTokens, stream: nativeStream,
          ...(nativeStream ? { oxlyc_wait_for_completion: true } : {}),
        }
  }
  return { method: 'POST', headers, body: JSON.stringify(body), redirect: 'error' }
}

function analysisResponseText(data, protocol) {
  if (protocol === 'anthropic') return (data?.content || []).filter((part) => part.type === 'text').map((part) => part.text).join('\n')
  if (protocol === 'openai-responses') return data?.output_text || (data?.output || [])
    .flatMap((item) => item.type === 'message' ? item.content || [] : [])
    .filter((part) => part.type === 'output_text').map((part) => part.text).join('\n')
  const content = data?.choices?.[0]?.message?.content
  return Array.isArray(content) ? content.filter(part => part.type === 'text').map(part => part.text).join('\n') : content
}

module.exports = { buildAnalysisRequest, analysisResponseText }
