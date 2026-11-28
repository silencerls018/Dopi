// One short real inference through the production text engine and native Codex adapter.
const fs = require('node:fs');
const { startQoderAgentServer } = require('../../dist-electron/ai/qoderAgent/chatServer.js');
const { listCodexModels, runCodexText, codexImageInputs } = require('../../dist-electron/ai/codexAgent/workerLaunch.js');
const { resolveCodexBin } = require('../../dist-electron/catalog/codexCli.js');
const { streamTextTask } = require('../../dist-electron/ai/streamTextTask.js');
(async () => {
  const bin = resolveCodexBin(), models = await listCodexModels(bin);
  const nativeModel = models.find(model => model.id === 'gpt-6-luna')?.id || models.find(model => model.isDefault)?.id;
  const opened = await startQoderAgentServer({ port: 0, backendName: 'Codex', modelKey: 'codex-agent', allowHermesPlaceholder: false,
    resolveEntry: () => ({ hostExe: bin, installDir: '' }), getModel: () => nativeModel,
    runAgent: (entry, prompt, system, onText, signal, timeout, selection, model, messages) =>
      runCodexText(entry.hostExe, prompt, system, onText, signal, timeout, selection, model, undefined, codexImageInputs(messages)),
  });
  if (!opened.ok) throw new Error(opened.error);
  try {
    let deltaText = '';
    const result = await streamTextTask({
      vendor: { key: 'codex-agent', name: 'Codex', enabled: true, authType: 'bearer', providerKind: 'openai-compatible', baseUrlHint: opened.handle.baseUrl, createdAt: '', updatedAt: '' },
      model: { vendorKey: 'codex-agent', modelKey: 'codex-agent', labelZh: 'Codex', enabled: true, kind: 'text', createdAt: '', updatedAt: '' },
      apiKey: opened.handle.token, prompt: '只回复：文本引擎验证成功',
    }, { onDelta: delta => { deltaText += delta; } });
    if (!result.text.includes('验证成功') || deltaText !== result.text) throw new Error('Production text engine did not return complete streamed text');
    fs.mkdirSync('.artifacts/codex-backend-desktop', { recursive: true });
    fs.writeFileSync('.artifacts/codex-backend-desktop/native-sdk.json', JSON.stringify({ passed: true, nativeModel, text: result.text, streamedDeltasMatch: true }, null, 2));
    console.log('PASS: production AI SDK text engine returned real native Codex text and matching deltas.');
  } finally { await opened.handle.close(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
