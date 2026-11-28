// Revalidate already generated test assets with the current adapter; never starts generation.
const fs = require('node:fs'), path = require('node:path');
const { app, nativeImage } = require('electron');
const root = path.resolve(__dirname, '../..'), provider = process.argv[2];
const output = path.join(root, '.artifacts/native-media/parameters', `${provider}-image`);
const prior = JSON.parse(fs.readFileSync(path.join(output, 'result.json')));
process.env.OXLYC_SETTINGS_DIR = path.join(prior.temp, 'settings');
app.setPath('userData', path.join(prior.temp, 'userData-recovery'));
app.whenReady().then(async () => {
  const { executeProcessOperation } = require(path.join(root, 'dist-electron/catalog/processOperation.js'));
  const result = await executeProcessOperation({ process: { bin: provider, parser: provider === 'codex' ? 'codex-cli-image' : 'native-media', args: ['query_result', provider, 'image'] },
    context: { providerMeta: { task_id: prior.taskId } }, projectId: `native-media-${provider}-image`,
    writeAsset: (_project, bytes, name) => { fs.writeFileSync(path.join(output, name), bytes); return { data: { url: `oxlyc-local://native-test/${name}` } }; } });
  const asset = prior.asset?.file || fs.readdirSync(output).filter(name => /\.(png|jpg|webp)$/.test(name)).map(name => path.join(output, name))[0];
  const parameters = provider === 'codex' ? result.request.parameters : JSON.parse(fs.readFileSync(path.join(prior.temp, 'settings/native-media-jobs', prior.taskId, 'job.json'))).parameters;
  let validationError = '';
  try { require(path.join(root, 'dist-electron/ai/nativeMedia/imageOutput.js')).verifyNativeImageOutput(asset, parameters); }
  catch(error) { validationError = error.message; }
  const image = nativeImage.createFromPath(asset), pixels = image.toBitmap();
  let transparentPixels = 0; for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 255) transparentPixels++;
  const verified = { parameters, ...image.getSize(), transparentPixels, matches: !validationError, validationError };
  fs.writeFileSync(path.join(output, 'revalidated.json'), JSON.stringify({ regenerated: false, verified, result }, null, 2));
  console.log(JSON.stringify({ provider, regenerated: false, status: result.response.gen_status, error: result.response.fail_reason, verified }));
  app.exit(result.response.gen_status === 'success' && !validationError ? 0 : 1);
}).catch(error => { console.error(error); app.exit(1); });
