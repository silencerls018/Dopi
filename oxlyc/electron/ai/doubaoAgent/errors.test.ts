import {expect,it} from 'vitest';
import {DoubaoDecisionError,doubaoHttpError} from './errors';
it.each([
  ['当前客户端已不提供选定模型，请刷新模型列表后重新选择。',422,'configuration_error'],
  ['豆包本机连接不可用。请完整退出豆包，再点“启动豆包连接”。',422,'configuration_error'],
  ['豆包 3.0 尚未通过兼容验证',422,'configuration_error'],
  ['豆包兼容检测失败（99.0.1）：缺少消息传输能力 fetch。',422,'configuration_error'],
  ['豆包聊天页尚未就绪。请在豆包打开聊天页后再验证，无需发送消息。',422,'configuration_error'],
  ['豆包模型路由配置格式不兼容，请更新接入组件。',422,'configuration_error'],
  ['豆包账号模型配置尚未加载，请等待客户端打开聊天界面后刷新。',422,'configuration_error'],
  ['豆包登录账号已变化，请刷新检测后重试；未复用原会话。',401,'account_changed'],
  ['豆包未确认停止本次任务，请在豆包内检查该测试/生成会话。',422,'native_result_unusable'],
  ['豆包任务状态为 failed，没有作为成功回复交给 BOT。',422,'native_result_unusable'],
  ['Doubao request failed: HTTP 413',422,'upstream_rejected_input'],
  ['Doubao request failed: HTTP 429',429,'rate_limit'],
  ['Doubao request failed: HTTP 503',502,'upstream_error'],
])('classifies %s without converting permanent failures to outages',(message,status,code)=>{
  expect(doubaoHttpError(new Error(message as string))).toMatchObject({status,code});
});
it('redacts credentials and classifies invalid output as permanent',()=>{
  const result=doubaoHttpError(new DoubaoDecisionError('bad Bearer secret123 token=hidden'));
  expect(result).toMatchObject({status:422,code:'invalid_output'});
  expect(result.message).not.toMatch(/secret123|hidden/);
});
