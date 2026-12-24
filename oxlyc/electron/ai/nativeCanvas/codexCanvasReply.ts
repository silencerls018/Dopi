/** Codex can send both deltas and a complete snapshot for each assistant item.
 * Only stream missing suffixes. If Codex revises a sentence, the final result
 * replaces the draft, since an append-only delta cannot retract it. */
export class CodexCanvasReply {
  private readonly parts = new Map<string | symbol, string>();
  private readonly finished = new Set<string>();

  append(id: string | undefined, delta: string) {
    if (!delta || id !== undefined && this.finished.has(id)) return '';
    const key = id ?? Symbol();
    this.parts.set(key, (this.parts.get(key) ?? '') + delta);
    return delta;
  }

  complete(id: string, snapshot: string) {
    if (this.finished.has(id)) return '';
    this.finished.add(id);
    const previous = this.parts.get(id) ?? '';
    if (!snapshot && previous) return '';
    this.parts.set(id, snapshot);
    return snapshot.startsWith(previous) ? snapshot.slice(previous.length) : '';
  }

  get text() {
    return [...this.parts.values()].join('');
  }
}
