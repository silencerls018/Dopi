import { spawn } from 'node:child_process';
import { DOUBAO_DESKTOP_CONNECT_LABEL } from '../../shared/canvasClientSetup';
import { doubaoConnectionStatus, type DoubaoLocation } from './runtime';

type ConnectionState = { available: boolean; identityMismatch?: boolean };
type ConnectionOptions = {
  check?: (location: DoubaoLocation) => Promise<ConnectionState>;
  launch?: (location: DoubaoLocation) => Promise<void>;
  wait?: () => Promise<void>;
  now?: () => number;
  timeoutMs?: number;
};
async function launch(location: DoubaoLocation) {
  const child = spawn(location.executablePath,
    ['--remote-debugging-port=9225', '--remote-debugging-address=127.0.0.1'],
    { detached: true, stdio: 'ignore', windowsHide: true });
  await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  child.unref();
}

// Reusing an already-running desktop does not apply new Chromium launch flags.
// Report that state instead of claiming success or terminating the user's work.
export async function ensureDoubaoConnection(location: DoubaoLocation, options: ConnectionOptions = {}) {
  const check = options.check || doubaoConnectionStatus;
  const now = options.now || Date.now;
  const wait = options.wait || (() => new Promise<void>(resolve => setTimeout(resolve, 250)));
  const mismatch = '豆包调试端点身份不匹配，请检查 9225 端口。';
  let state = await check(location);
  if (state.identityMismatch) throw new Error(mismatch);
  if (state.available) return;
  await (options.launch || launch)(location);
  const deadline = now() + (options.timeoutMs ?? 12000);
  while (now() < deadline) {
    // A newly launched process can publish an empty page list first. Only
    // repeat read-only discovery until an identifiable Doubao page appears.
    state = await check(location);
    if (state.available && !state.identityMismatch) return;
    await wait();
  }
  if (state.identityMismatch) throw new Error(mismatch);
  throw new Error(`豆包本机连接不可用：启动后未检测到连接端口。若豆包已在后台运行，请从菜单或托盘完整退出后再点“${DOUBAO_DESKTOP_CONNECT_LABEL}”；若刚启动，请等待聊天界面加载后重试。`);
}
