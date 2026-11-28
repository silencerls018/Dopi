// Real native accounts, isolated Oxlyc settings/projects. Explicit invocation spends account quota.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { app } = require('electron');
const root = path.resolve(__dirname, '../..');
const provider = process.argv[2] || 'qoder', kind = process.argv[3] || 'image';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), `oxlyc-native-${provider}-${kind}-`));
process.env.OXLYC_SETTINGS_DIR = path.join(temp, 'settings');
process.env.OXLYC_PROJECTS_DIR = path.join(temp, 'projects');
process.env.OXLYC_NATIVE_MEDIA_TRACE = '1';
const output = path.join(root, '.artifacts/native-media', process.env.OXLYC_NATIVE_MEDIA_PARAMETER_TEST === '1' ? `parameters/${provider}-${kind}` : `${provider}-${kind}`);
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(temp, 'userData'));
app.whenReady().then(async () => {
  const service = require(path.join(root, 'dist-electron/ai/nativeMedia/service.js'));
  const { executeProcessOperation } = require(path.join(root, 'dist-electron/catalog/processOperation.js'));
  const summary = { provider, kind, temp, startedAt: new Date().toISOString() };
  try {
    if (provider === 'qoder' && process.env.OXLYC_NATIVE_MEDIA_QODER_MODEL) {
      await require(path.join(root, 'dist-electron/ai/qoderAgent/service.js')).configureQoderAgent({ model: process.env.OXLYC_NATIVE_MEDIA_QODER_MODEL });
    }
    const status = await service.getNativeMediaStatus(provider, true);
    summary.status = status;
    console.log(JSON.stringify({ status }));
    if (process.env.OXLYC_NATIVE_MEDIA_PROBE_ONLY === '1') {
      const native = await require(path.join(root, 'dist-electron/ai/nativeMedia/inventory.js')).mediaLogin(provider);
      console.log(JSON.stringify({ models: native.models })); app.exit(0); return;
    }
    await service.setNativeMediaEnabled(provider, kind, true);
    const vendorKey = provider === 'codex' ? 'codex-local' : `${provider}-native-${kind}`;
    const input = { process: { bin: provider, parser: provider === 'codex' ? 'codex-cli-image' : 'native-media', args: ['create', provider, kind] },
      context: { model: { modelKey: provider === 'codex' ? 'codex-imagegen' : `${vendorKey}/default` },
        request: { prompt: process.env.OXLYC_NATIVE_MEDIA_PROMPT || (kind === 'image' ? 'A single small orange paper boat on a plain pale blue background, simple illustration, no text.'
          : 'A single orange paper boat gently drifting on calm blue water. Static camera, no people, no text, shortest supported duration.'),
          params: JSON.parse(process.env.OXLYC_NATIVE_MEDIA_PARAMS || '{}') } },
      projectId: `native-media-${provider}-${kind}`,
      writeAsset: (_projectId, bytes, name, type) => {
        const file = path.join(output, name); fs.writeFileSync(file, bytes);
        summary.asset = { file, bytes: bytes.length, type };
        return { data: { url: `oxlyc-local://native-test/${name}` } };
      },
    };
    const submitted = await executeProcessOperation(input); summary.taskId = submitted.response.submit_id;
    console.log(JSON.stringify({ submitted: submitted.response }));
    let last = '';
    for (let i = 0; i < 360; i++) {
      await new Promise(resolve => setTimeout(resolve, 2000));
      const result = await executeProcessOperation({ ...input, process: { ...input.process, args: ['query_result', provider, kind] },
        context: { providerMeta: { task_id: summary.taskId } } });
      const state = result.response;
      if (state.gen_status !== last || i % 15 === 0) console.log(JSON.stringify({ elapsed: (i + 1) * 2, state }));
      last = state.gen_status;
      if (['success', 'fail'].includes(last)) { summary.result = state; break; }
    }
    if (!summary.asset) throw new Error(summary.result?.fail_reason || 'No media artifact before deadline');
    summary.ok = true;
  } catch (error) { summary.ok = false; summary.error = error.message; console.error(summary.error); }
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ ok: summary.ok, asset: summary.asset, error: summary.error }));
  app.exit(summary.ok ? 0 : 1);
}).catch(error => { console.error(error.message); app.exit(1); });
