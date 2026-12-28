// V7 has the same managed runtime payloads as V8 without product licensing.
exports.default = async function beforePack(context) {
  const { configurePtyTarget, normalizeArch, targetPackageName } = require('./platform-binaries.cjs');
  const { packager: { projectDir }, electronPlatformName: platform, arch } = context;
  configurePtyTarget(context);
  require('./agent-runtime.cjs').configureAgentSdkFilters(context);
  require('./prompt-library-distribution.cjs').prepareBuilderPromptLibrary(projectDir);
  if (platform === 'win32' || platform === 'darwin') {
    const node = require('../runtime/prepare-node-runtime.cjs');
    if (platform === 'darwin') await node.prepareMacNode(projectDir, normalizeArch(arch));
    else await node.prepare();
    require('./runtime-entries.cjs').stageRuntimeChecks(projectDir, targetPackageName(platform, arch));
  }
  await require('../depth/check-bundled-tool.cjs').default(context);
};
