const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
// Each reviewed example is bound to its exact path and token hash. This includes
// a URL slug in the bundled Hermes redaction docs. Other matches still fail.
const reviewedFixtures = require('./privacy-reviewed-fixtures.json');

const secretPatterns = [
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----[A-Za-z0-9+/=\r\n\\]{40,}-----END (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g],
  ['provider-token', /\b(?:sk-(?:proj-|ant-api\d+-)?[A-Za-z0-9_-]{24,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,}|AIza[0-9A-Za-z_-]{35})\b/g],
  ['aws-access-key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
];
function placeholder(value) {
  return /EXAMPLE|PLACEHOLDER|YOUR[_-]|FAKE[_-]|DUMMY[_-]|fixture|example|placeholder/.test(value)
    || /^sk-(?:or-v1-)?your-(?:[a-z]+-)*api-key$/i.test(value)
    || /^(?:sk-|ghp_)([a-zA-Z0-9])\1+$/.test(value)
    || /^(?:sk-(?:ant-(?:api\d+|oat\d+)-)?)(?:test|fake|dummy|invalid|not-a-real)[_-]/i.test(value);
}
function privatePath(file) {
  const normalized = file.replaceAll('\\', '/');
  // This upstream file is a public model capability catalog, not user settings.
  if (normalized === 'Hermes/website/static/api/model-catalog.json') return false;
  const parts = normalized.split('/');
  // Update candidates and emergency rollback snapshots belong to this machine,
  // never to a shipped archive or extraResources tree.
  return parts.some(part => /^\.hermes-update-/i.test(part)
    || ['.runtime', '.workbuddy', '.codex', '.hermes', '.qoder', '.codebuddy', 'prompt-library-covers', 'prompt-library-backups', 'prompt-library-git-cache'].includes(part))
    || /(?:^|\/)(?:model-catalog|prompt-library-user|prompt-sync-target|license-device|auth|credentials|cookies|Local State|Cookies)(?:\.json)?$/i.test(normalized)
    || /(?:^|\/)\.env(?:\.[^/]*)?$/.test(normalized) && !/(?:example|template|sample)/i.test(normalized)
    || /(?:^|\/)resources\/prompt-library\/(?:media(?:\/|$)|sync-target\.json$)/.test(normalized)
    || /\.(?:pfx|p12|key|sqlite|sqlite3|db)$/i.test(normalized);
}
function inspectContent(file, bytes) {
  const issues = [];
  if (privatePath(file)) issues.push({ file, rule: 'private-data-path' });
  const normalized = file.replaceAll('\\', '/');
  if (/resources\/prompt-library\/prompts\.json$/.test(normalized)) {
    try {
      const bundle = JSON.parse(bytes.toString('utf8'));
      if (bundle.schema !== 'oxlyc-prompt-bundle/v2' || !Array.isArray(bundle.prompts) || bundle.prompts.length) throw Error();
    } catch { issues.push({ file, rule: 'personal-prompt-bundle' }); }
  }
  if (bytes.includes(0) || !/\.(?:[cm]?js|ts|tsx|json|ya?ml|md|txt|html|py|sh|env|pem|ps1)$/i.test(normalized)) return issues;
  const text = bytes.toString('utf8');
  for (const [rule, pattern] of secretPatterns) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const reviewed = reviewedFixtures[normalized]?.includes(crypto.createHash('sha256').update(match[0]).digest('hex'));
      if (!placeholder(match[0]) && !reviewed) {
        issues.push({ file, rule, line: text.slice(0, match.index).split('\n').length });
        break;
      }
    }
  }
  if (/^(?:oxlyc\/)?resources\/.+\.json$/.test(normalized)) {
    const check = value => {
      if (!value || typeof value !== 'object') return false;
      return Object.entries(value).some(([key, field]) => {
        if (/^(?:api_?keys?(?:ByVendor)?|(?:[a-z]+_)?api_key|access_?token|refresh_?token|client_?secret|password|authorization|cookies?|session_?token)$/i.test(key)) {
          if (typeof field === 'string' && field.trim() && !placeholder(field) && !/^\$\{[^}]+\}$/.test(field)) return true;
          if (field && typeof field === 'object' && Object.keys(field).length) return true;
        }
        return check(field);
      });
    };
    try { if (check(JSON.parse(text))) issues.push({ file, rule: 'credential-bearing-resource' }); } catch { /* Other validators check JSON syntax. */ }
  }
  return issues;
}
function assertClean(issues) {
  if (issues.length) throw Error('Private data cannot be distributed:\n' + issues.map(item => `${item.file}${item.line ? ':' + item.line : ''} [${item.rule}]`).join('\n'));
}
function inspectTree(root) {
  const issues = [];
  function walk(directory) {
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, item.name), relative = path.relative(root, absolute).replaceAll('\\', '/');
      if (item.isSymbolicLink()) { issues.push({ file: relative, rule: 'unexpected-release-symlink' }); continue; }
      if (item.isDirectory()) walk(absolute);
      else {
        const stat = fs.statSync(absolute);
        if (stat.size > 64 * 1024 * 1024 && !/\.(?:json|txt|[cm]?js)$/.test(relative)) {
          if (privatePath(relative)) issues.push({ file: relative, rule: 'private-data-path' });
        } else issues.push(...inspectContent(relative, fs.readFileSync(absolute)));
      }
    }
  }
  walk(root);
  return issues;
}
module.exports = { inspectContent, inspectTree, assertClean, privatePath };
