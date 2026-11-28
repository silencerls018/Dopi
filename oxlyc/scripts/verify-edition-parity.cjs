'use strict';
// Checks whole source trees, including uncommitted files. The reviewed hashes
// are exceptions for licensing/custom additions, not broad directory ignores.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const snapshotPath = 'oxlyc/docs/edition-parity-exceptions.json';
function tracked(root) {
  return execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 ** 2 }).split('\0').filter(Boolean);
}
function ignored(name) {
  // Personal prompt/media sources are never propagated into another edition.
  return name === snapshotPath || name.startsWith('oxlyc/resources/prompt-library/');
}
function fingerprint(root, name) {
  const file = path.join(root, name);
  if (!fs.existsSync(file)) return null;
  const data = fs.readFileSync(file);
  const bytes = data.includes(0) ? data : Buffer.from(data.toString('utf8').replace(/\r\n/g, '\n'));
  return createHash('sha256').update(bytes).digest('hex');
}
function differences(base, target) {
  const names = [...new Set([...tracked(base), ...tracked(target)])].filter(name => !ignored(name)).sort();
  return { files: names.length, differences: names.flatMap(file => {
    const baseHash = fingerprint(base, file), targetHash = fingerprint(target, file);
    return baseHash === targetHash ? [] : [{ file, baseHash, targetHash }];
  }) };
}
function verify(base, target, edition, snapshot) {
  const expected = snapshot.editions[edition];
  if (!Array.isArray(expected)) throw Error('Expected edition v8 or custom');
  const result = differences(base, target), current = new Map(result.differences.map(entry => [entry.file, entry]));
  const failures = [];
  for (const entry of expected) {
    const actual = current.get(entry.file);
    if (!actual || actual.baseHash !== entry.baseHash || actual.targetHash !== entry.targetHash)
      failures.push(`Review changed edition difference: ${entry.file}`);
    current.delete(entry.file);
  }
  for (const file of current.keys()) failures.push(`Unsynchronized/unreviewed difference: ${file}`);
  if (failures.length) throw Error(failures.join('\n'));
  return { edition, checkedFiles: result.files, reviewedDifferences: expected.length, unexpectedDifferences: 0 };
}
module.exports = { differences, verify };
if (require.main === module) {
  const [base, target, edition] = process.argv.slice(2);
  if (!base || !target || !edition) throw Error('Usage: node scripts/verify-edition-parity.cjs <base repo> <target repo> <v8|custom>');
  try { console.log(JSON.stringify(verify(path.resolve(base), path.resolve(target), edition,
    JSON.parse(fs.readFileSync(path.join(__dirname, '../docs/edition-parity-exceptions.json'), 'utf8'))))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
