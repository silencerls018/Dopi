// V7 has the same managed runtime payloads as V8 without product licensing.
exports.default = async function beforePack(context) {
  require('./prompt-library-distribution.cjs').prepareBuilderPromptLibrary(context.packager.projectDir);
  if (context.electronPlatformName === 'win32') {
    await require('../runtime/prepare-node-runtime.cjs').prepare();
    require('./windows-runtime.cjs').stageWindowsRuntimeChecks(context.packager.projectDir);
  }
  await require('../depth/check-bundled-tool.cjs').default(context);
};
