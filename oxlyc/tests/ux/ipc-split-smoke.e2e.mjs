// Current media, onboarding and catalog IPC smoke test.
// Retired timeline-export and Socket.IO group-chat bridges must stay absent.
import { _electron as electron } from "playwright";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

let passed = 0;
function assert(cond, label) {
  if (!cond) throw new Error(`IPC-SMOKE FAIL: ${label}`);
  passed += 1;
  console.log(`  ✓ ${label}`);
}

const app = await electron.launch({
  executablePath: require("electron"),
  args: ["."],
  cwd: repoRoot,
  env: { ...process.env, OXLYC_E2E_SMOKE: "1" },
});

try {
  const win = await app.firstWindow();
  await win.waitForLoadState("domcontentloaded");
  await win.waitForTimeout(1500);

  const r = await win.evaluate(async () => {
    const d = window.oxlycDesktop;
    const out = {};
    out.retiredBridgesAbsent = !d.exports && !d.groupChat;
    try {
      await d.media.assetInfo({ url: '' });
      out.mediaInfo = 'RESOLVED_UNEXPECTED';
    } catch (error) {
      out.mediaInfo = String(error?.message || error);
    }
    // 3) onboarding IPC：test-connection 空 baseUrl → registerOnboardingIpc + catalogStore.normalizeProviderKind
    out.onboardTest = await d.onboarding.testConnection({});
    // 4) onboarding IPC：manual-commit 空 → registerOnboardingIpc → catalogCommit.commitManualOpenAiCompatibleModels
    out.onboardCommit = await d.onboarding.manualCommit({});
    // 5) catalog 读 IPC（catalogStore）：health + 列表
    out.health = d.modelCatalog?.health?.() ?? d.modelCatalog?.getHealth?.() ?? null;
    out.vendorCount = (d.modelCatalog?.listVendors?.() ?? []).length;
    return out;
  });

  console.log("  probe result:", JSON.stringify(r));

  // 接线判定：handler 未注册时 invoke 会以 "No handler registered" 拒绝；
  // 下面断言它们各自路由到了真实业务函数（返回业务错/业务结果，而非 "No handler"）。
  assert(r.retiredBridgesAbsent, 'retired export and group-chat bridges are absent');
  assert(/素材不是可读取的本地文件/.test(r.mediaInfo), 'media asset-info reaches the active local metadata handler');
  assert(r.onboardTest && r.onboardTest.ok === false && /http/i.test(r.onboardTest.error || ""), "oxlyc:onboarding:test-connection 路由到 onboardingIpc（空地址返回业务错）");
  assert(r.onboardCommit && r.onboardCommit.ok === false, "oxlyc:onboarding:manual-commit 路由到 catalogCommit（空入参优雅失败）");
  assert(r.vendorCount >= 1, "catalog 读 IPC 经 catalogStore 返回内置 vendor");

  console.log(`\nIPC-SMOKE PASS: ${passed} assertions`);
} catch (error) {
  console.error(`\n${error?.message || error}`);
  await app.close().catch(() => undefined);
  process.exit(1);
} finally {
  await app.close().catch(() => undefined);
}
