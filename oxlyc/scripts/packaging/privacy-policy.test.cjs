const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { inspectContent } = require('./privacy-policy.cjs');
test('rejects personal prompt bundles, media, local profiles and encrypted credential stores', () => {
  for (const file of ['resources/prompt-library/media/a.png', '.runtime/hermes/.env', 'resources/model-catalog.json', '.codex/config.toml'])
    assert.ok(inspectContent(file, Buffer.from('{}')).length, file);
  assert.ok(inspectContent('resources/prompt-library/prompts.json', Buffer.from(JSON.stringify({ schema: 'oxlyc-prompt-bundle/v2', prompts: [{ prompt: 'personal' }] }))).length);
  assert.ok(inspectContent('resources/settings.json', Buffer.from(JSON.stringify({ apiKeysByVendor: { provider: { enc: 'safeStorage', apiKey: 'ciphertext' } } }))).some(item => item.rule === 'credential-bearing-resource'));
});
test('empty prompt defaults and public licensing identifiers are distributable', () => {
  assert.deepEqual(inspectContent('resources/prompt-library/prompts.json', Buffer.from('{"schema":"oxlyc-prompt-bundle/v2","prompts":[]}')), []);
  assert.deepEqual(inspectContent('resources/licensing/config.json', Buffer.from('{"clientId":"desktop","gatewayUrl":"https://license.example.com"}')), []);
  assert.deepEqual(inspectContent('vendor/docs/models.md', Buffer.from('sk-or-v1-your-openrouter-api-key')), []);
});
test('rejects Hermes update candidates and rollback copies without rejecting the selected UI', () => {
  for (const file of ['.generated/.hermes-update-release-0230/hermes-desktop/index.html',
    'hermes-desktop/.hermes-update-test/previous/assets/chunk.js',
    'hermes-official-build\\.hermes-update-test\\request.json']) {
    assert.ok(inspectContent(file, Buffer.from('fixture')).some(issue => issue.rule === 'private-data-path'), file);
  }
  for (const file of ['hermes-desktop/index.html', 'hermes-desktop/assets/chunk.js',
    'hermes-official-build/scripts/hermes-desktop-build.mjs']) {
    assert.deepEqual(inspectContent(file, Buffer.from('fixture')), [], file);
  }
});
test('only the reviewed Hermes URL documentation slug is allowed in the runtime', () => {
  const file = 'hermes-agent/agent/redaction/url.py';
  const slug = ['sk', 'hynix', 'earnings', '2026', '12', '04'].join('-');
  assert.deepEqual(inspectContent(file, Buffer.from(slug)), []);
  assert.ok(inspectContent('other.py', Buffer.from(slug)).some(issue => issue.rule === 'provider-token'));
  const changed = slug.slice(0, -1) + '5';
  assert.ok(inspectContent(file, Buffer.from(slug + '\n' + changed)).some(issue => issue.rule === 'provider-token'));
});
test('new provider credentials and private keys are rejected without printing their values', () => {
  const key = 'sk-' + crypto.randomBytes(30).toString('hex');
  const issues = inspectContent('app.js', Buffer.from(`const key = '${key}'`));
  assert.ok(issues.length); assert.ok(!JSON.stringify(issues).includes(key));
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  assert.ok(inspectContent('app.pem', Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' }))).length);
  assert.ok(inspectContent('Hermes/tests/acp_adapter/test_acp_logging_redaction.py', Buffer.from(key)).length, 'Reviewed file cannot admit a new token');
});
