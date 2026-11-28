/** Per-connection read coalescing. Never use for mutations or share across homes. */
export class SharedRead {
  private readonly flights = new Map<string, Promise<unknown>>();
  private readonly failures = new Map<string, { error: unknown; until: number }>();

  run(method: string, params: Record<string, unknown>, timeoutMs: number,
    send: (wireTimeoutMs: number) => Promise<unknown>): Promise<unknown> {
    const key = JSON.stringify([method, params], (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);
    for (const [entry, failure] of this.failures) if (failure.until <= Date.now()) this.failures.delete(entry);
    const failure = this.failures.get(key);
    if (failure) return Promise.reject(failure.error);
    let flight = this.flights.get(key);
    if (!flight) {
      const started = Date.now();
      // A caller's deadline must not discard the read while the server still works.
      // Bound the transport lifetime separately; there is no automatic retry.
      flight = Promise.resolve().then(() => send(90_000)).then(value => {
        if (Date.now() - started >= 5_000) console.warn(`[Hermes read] ${method} completed in ${Date.now() - started}ms`);
        return value;
      }, error => {
        console.warn(`[Hermes read] ${method} failed after ${Date.now() - started}ms`);
        if (this.failures.size >= 64) this.failures.delete(this.failures.keys().next().value!);
        this.failures.set(key, { error, until: Date.now() + 15_000 });
        throw error;
      }).finally(() => { this.flights.delete(key); });
      this.flights.set(key, flight);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Hermes ${method} read timed out; the existing read is still pending`)),
        Math.min(90_000, Math.max(1_000, timeoutMs)));
      // A result belongs to each caller: catalog adapters may annotate their copy.
      flight.then(value => { clearTimeout(timer); try { resolve(structuredClone(value)); } catch (error) { reject(error); } },
        error => { clearTimeout(timer); reject(error); });
    });
  }
}
