/** Permanent adapter failures must not look like a transient server outage. */
export class DoubaoDecisionError extends Error {
  readonly code = 'invalid_output';
}
export class DoubaoInputError extends Error {
  readonly code = 'unsupported_input';
}
export function doubaoHttpError(error: Error) {
  const message = error.message.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/(["']?(?:access_token|refresh_token|token|apiKey)["']?\s*[:=]\s*)["']?[^\s,"'}]+["']?/gi, '$1[redacted]').slice(0, 1500);
  // Hermes treats 400 as a possible context overflow. Use 422 for a contract
  // requiring user/adapter correction, as the other structured adapters do.
  if (error instanceof DoubaoDecisionError || error instanceof DoubaoInputError) return {status:422,code:error.code,message};
  if (/请先.*登录|登录账号已变化/.test(message)) return {status:401,code:'account_changed',message};
  if (/豆包兼容检测失败|豆包聊天页尚未就绪|豆包模型.*(?:不兼容|尚未加载|不完整|重复)|豆包账号模型配置|豆包模型选择器尚未加载/.test(message)) return {status:422,code:'configuration_error',message};
  if (/当前客户端已不提供选定模型|豆包.*(?:模型|安装路径|本机连接|调试端点|账号状态).*(?:不可用|失效|未就绪|不匹配|没有提供)|豆包没有提供选定模型|尚未通过兼容验证|豆包接入组件缺失|runtime parameters are not ready|Runtime identity does not match/i.test(message)) {
    return {status:422,code:'configuration_error',message};
  }
  if (/自身的任务执行能力|未确认停止本次任务|豆包未返回文本回复|豆包任务状态为/.test(message)) return {status:422,code:'native_result_unusable',message};
  if (/HTTP (?:400|413|422)\b/.test(message)) return {status:422,code:'upstream_rejected_input',message};
  if (/HTTP (?:401|403)\b/.test(message)) return {status:401,code:'account_unavailable',message};
  if (/rate.?limit|quota|\b429\b/i.test(message)) return {status:429,code:'rate_limit',message};
  if (error.name === 'AbortError') return {status:422,code:'cancelled',message};
  return {status:502,code:'upstream_error',message};
}
