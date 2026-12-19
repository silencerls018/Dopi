// Preserve the Windows entry points used by release audits and isolated stages.
const { stageRuntimeChecks, verifyRuntimeChecks } = require('./runtime-entries.cjs');

exports.stageWindowsRuntimeChecks = root => stageRuntimeChecks(root, 'win32-x64');
exports.verifyWindowsRuntimeChecks = (root, resources) => verifyRuntimeChecks(root, resources, 'win32-x64');
