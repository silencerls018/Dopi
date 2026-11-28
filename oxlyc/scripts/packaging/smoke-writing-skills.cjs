// Run with the matching Electron binary: electron smoke-writing-skills.cjs <unpacked-package>.
const { app } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');

const archive = path.resolve(process.argv[2], 'resources/app.asar');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-fresh-writing-'));
app.setPath('userData', profile);
app.setAppPath(archive);
delete process.env.OXLYC_SETTINGS_DIR;

app.whenReady().then(() => {
  const requireApp = createRequire(path.join(archive, 'package.json'));
  const writing = requireApp('./dist-electron/dramaAssets/writingDirectory.js');
  const library = writing.getWritingDirectory();
  assert.equal(library, path.join(profile, 'writing-skills'));
  const id = writing.defaultDirectoryWritingSkillId();
  const starter = writing.readDirectoryWritingSkill(id);
  assert.equal(starter.name, 'cinematic-director');
  assert.deepEqual(writing.listDirectoryWritingSkills().map(skill => skill.id), [id]);
  const editable = path.join(library, starter.name);
  const bundled = path.join(archive, 'resources/writing-skills', starter.name);
  for (const file of starter.files) {
    assert.deepEqual(Buffer.from(file.bytes), fs.readFileSync(path.join(bundled, file.relativePath)));
  }
  const template = 'templates/portrait.md';
  const replacement = 'Custom portrait lighting for this project.';
  fs.writeFileSync(path.join(editable, template), replacement);
  const rewritten = writing.readDirectoryWritingSkill(id).files.find(file => file.relativePath === template);
  assert.equal(Buffer.from(rewritten.bytes).toString('utf8'), replacement);
  assert.notEqual(fs.readFileSync(path.join(bundled, template), 'utf8'), replacement);
  const custom = path.join(profile, 'shared-writing');
  fs.mkdirSync(custom);
  writing.setWritingDirectory(custom);
  assert.equal(writing.getWritingDirectory(), fs.realpathSync(custom));
  assert.deepEqual(fs.readdirSync(custom), []);
  console.log(JSON.stringify({ passed: true, writingSkillFiles: starter.files.length, archive, library }));
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
