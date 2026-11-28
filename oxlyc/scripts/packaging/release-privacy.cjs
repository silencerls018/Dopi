const path = require('node:path');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { unzipSync } = require('fflate');
const builder = createRequire(require.resolve('electron-builder'));
const asar = createRequire(builder.resolve('app-builder-lib'))('@electron/asar');
const privacy = require('./privacy-policy.cjs');
const { assertReleasePromptLibrary } = require('./prompt-library-distribution.cjs');

const dramaSkill = 'resources/drama-master-table/drama-master-table.zip';
const exampleRoot = 'drama-master-table/assets/example/';
// Review the public sample bytes when a fixture or the generated example report changes.
const publicExamples = new Map([
  ['README.md', '72adf5ff22201ab899adaa01a3078bee7a2c5e33491fcfefe3a10c912d1a4263'],
  ['末班车.html', 'c3046e7b34add83f591af63de4b9edda7030e1e9326523237dd2cd524b1a86f0'],
  ['末班车.json', 'a7b6711ec2a38ffbc1bc2cf879e1c02194804a551c7a0ec30e318099f1663466'],
  ['末班车.txt', 'f4b58f6f0c46ce11df130905f18d2a4a704ff2149b586c26dc868450fca76fb3'],
  ['legacy-synthetic.json', '28e2fdf0501138e966d7bb7dec19a63dd6f4c9f2ef6263dca08a3bf9ea1b53b5'],
]);

function assertPublicDramaExamples(archive) {
  const pending = new Map(publicExamples);
  const bytes = asar.extractFile(archive, path.normalize(dramaSkill));
  const examples = unzipSync(bytes, { filter(entry) {
    if (!entry.name.startsWith(exampleRoot) || entry.name.endsWith('/')) return false;
    const name = entry.name.slice(exampleRoot.length);
    if (!pending.has(name)) throw Error('Unexpected drama Skill example: ' + name);
    pending.delete(name);
    return true;
  } });
  if (pending.size) throw Error('Missing drama Skill examples: ' + [...pending.keys()].join(', '));
  for (const [entry, contents] of Object.entries(examples)) {
    const name = entry.slice(exampleRoot.length);
    if (createHash('sha256').update(contents).digest('hex') !== publicExamples.get(name)) {
      throw Error('Unreviewed drama Skill example content: ' + name);
    }
  }
}

// Shared by V7, V8 and custom builds. Audit final bytes, including extraResources
// and app.asar.unpacked, so a later copy step cannot bypass source exclusions.
function assertReleasePrivacy(resources) {
  const archive = path.join(resources, 'app.asar');
  const promptLibrary = assertReleasePromptLibrary(archive);
  assertPublicDramaExamples(archive);
  const issues = [];
  for (const name of asar.listPackage(archive)) {
    const relative = name.replaceAll('\\', '/').replace(/^\//, '');
    const archivePath = path.join(...relative.split('/'));
    const info = asar.statFile(archive, archivePath);
    if (info.files) continue;
    if (info.link) { issues.push({ file: relative, rule: 'unexpected-release-symlink' }); continue; }
    if (privacy.privatePath(relative) || /\.(?:[cm]?js|ts|tsx|json|ya?ml|html|txt|md|py|sh|env|pem|ps1)$/i.test(relative))
      issues.push(...privacy.inspectContent(relative, asar.extractFile(archive, archivePath)));
  }
  privacy.assertClean([...issues, ...privacy.inspectTree(resources)]);
  return { ...promptLibrary, privacyIssues: 0 };
}
module.exports = { assertReleasePrivacy };
