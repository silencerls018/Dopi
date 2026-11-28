const HERMES_HOST = 'oxlyc-local://hermes';
const SKILLS_HUB_ORIGIN = 'https://hermes-agent.nousresearch.com';
const SKILLS_HUB_FALLBACK = 'https://nousresearch.github.io';

/** Only our local documents receive our policy; websites keep their own CSP. */
export function contentSecurityPolicyForUrl(url: string, dev = false, rendererUrl = '', workbenchUrl = ''): string | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  const hermes = parsed.protocol === 'oxlyc-local:' && parsed.hostname === 'hermes';
  const local = parsed.protocol === 'file:' || parsed.protocol === 'oxlyc-local:'
    || (dev && parsed.origin === 'http://127.0.0.1:5273');
  if (!local) return null;
  // The sandboxed master-table reader inherits the packaged workbench's CSP.
  // Only these two versioned, application-owned scripts may execute inline.
  const readerScripts = parsed.protocol === 'file:' && parsed.href.split(/[?#]/, 1)[0] === workbenchUrl
    ? " 'sha256-a6ncylFRQzp7B1BhjbadNXhTqdTEhU0/JMW6tKnK+jA=' 'sha256-Awd74v3uHN+g+QJH3j0wLCY7Z4GwBjsbGa1AR3hjYIY='" : '';
  return [
    "default-src 'self' oxlyc-local:",
    "img-src 'self' oxlyc-local: https: data: blob:",
    `media-src 'self' oxlyc-local: https: data: blob:${hermes ? ' hermes-media:' : ''}`,
    `font-src 'self' data:${hermes ? ' https://fonts.gstatic.com' : ''}`,
    "object-src 'none'", "base-uri 'self'",
    `frame-src ${HERMES_HOST}${rendererUrl ? ` ${rendererUrl.split('?')[0]}` : ''}${hermes ? ` ${SKILLS_HUB_ORIGIN} ${SKILLS_HUB_FALLBACK}` : ''}`,
    "worker-src 'self' blob:",
    dev ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: http://127.0.0.1:5273"
      : "script-src 'self' 'wasm-unsafe-eval' blob:" + readerScripts,
    `style-src 'self' 'unsafe-inline'${hermes ? ' https://fonts.googleapis.com' : ''}`,
    `connect-src 'self' oxlyc-local: https: blob:${hermes ? ' hermes-media:' : ''}${dev ? ' ws://127.0.0.1:5273 http://127.0.0.1:5273' : ''}`,
  ].join('; ');
}
