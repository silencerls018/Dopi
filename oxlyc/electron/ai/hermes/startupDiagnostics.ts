import { StringDecoder } from 'node:string_decoder';
import { formatPortableRuntimeError, sanitizePortableRuntimeDiagnosticText } from './portable/diagnostics';

const HALF_LIMIT = 32 * 1024;
class StartupOutput {
  private readonly decoder = new StringDecoder('utf8');
  private head = '';
  private tail = '';
  private length = 0;
  append(chunk: Buffer | string): void {
    const text = typeof chunk === 'string' ? chunk : this.decoder.write(chunk);
    this.length += text.length;
    const needed = Math.max(0, HALF_LIMIT - this.head.length);
    this.head += text.slice(0, needed);
    this.tail = (this.tail + text.slice(needed)).slice(-HALF_LIMIT);
  }
  end(): void { this.append(this.decoder.end()); }
  snapshot(sanitize: (text: string) => string) {
    const omittedCharacters = Math.max(0, this.length - this.head.length - this.tail.length);
    return { truncated: omittedCharacters > 0, omittedCharacters,
      text: sanitize(this.head + (omittedCharacters ? `\n[Startup output truncated: ${omittedCharacters} characters omitted; first and last 32768 characters retained]\n` : '') + this.tail) };
  }
}

type StartupProcess = { stdout?: NodeJS.ReadableStream | null; stderr?: NodeJS.ReadableStream | null };
/** Startup-only, bounded stdout/stderr. Never collect model output after readiness. */
export class HermesStartupDiagnostics {
  private readonly output = { stdout: new StartupOutput(), stderr: new StartupOutput() };
  private readonly listeners: Array<() => void> = [];
  private readonly secrets: string[];
  private stopped = false;
  private exitCode: unknown;
  private signal: unknown;
  constructor(child: StartupProcess, env: NodeJS.ProcessEnv, private readonly phase: string) {
    this.secrets = Object.entries(env).filter(([key, value]) => value && /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTHORIZATION)/i.test(key)).map(([, value]) => value!);
    for (const channel of ['stdout', 'stderr'] as const) {
      const stream = child[channel];
      if (!stream) continue;
      const collect = (chunk: Buffer | string) => this.output[channel].append(chunk);
      stream.on('data', collect);
      this.listeners.push(() => { stream.removeListener('data', collect); stream.resume(); });
    }
  }
  exit(code: unknown, signal: unknown): void {
    if (!this.stopped) { this.exitCode = code; this.signal = signal; }
  }
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    for (const unsubscribe of this.listeners.splice(0)) unsubscribe();
    this.output.stdout.end(); this.output.stderr.end();
  }
  sanitize(text: string): string { return sanitizePortableRuntimeDiagnosticText(text, this.secrets); }
  attach<T extends Error>(target: T, original: unknown): T {
    this.stop();
    target.message = this.sanitize(target.message);
    target.stack = this.sanitize(original instanceof Error ? original.stack || target.stack || '' : target.stack || '');
    return Object.assign(target, {
      diagnostics: { phase: this.phase, exitCode: this.exitCode, signal: this.signal,
        stdout: this.output.stdout.snapshot(text => this.sanitize(text)),
        stderr: this.output.stderr.snapshot(text => this.sanitize(text)) },
      details: this.sanitize(formatPortableRuntimeError(original)),
    });
  }
}
