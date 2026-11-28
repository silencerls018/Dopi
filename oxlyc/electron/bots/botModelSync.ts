import type { BotModelTarget } from './botModelConfig';
import { DEFAULT_REASONING_EFFORT, REASONING_EFFORT_VALUES } from './hermesReasoning.generated';

export type BotModelRoute = { home: string; profile: string };
export type BotModelSyncStatus = {
  actual: BotModelTarget; pending?: BotModelTarget; error?: string; selectionId: string;
};
export type BotModelSwitchResult = { confirm_required?: boolean; confirm_message?: string; confirm?: string; deferred?: boolean };
export type BotModelRpc = (route: BotModelRoute, method: string, params: Record<string, unknown>) => Promise<unknown>;
type Info = Record<string, unknown> & Partial<BotModelTarget>;
type State = BotModelSyncStatus & { turnStartedAt: number; nextTurn?: boolean };
const identity = (route: BotModelRoute, session: string) => JSON.stringify([route.home, route.profile, session]);
const targetOf = (info: Info): BotModelTarget => ({ model: String(info.model || ''), provider: String(info.provider || ''),
  ...(typeof info.reasoning_effort === 'string' ? { reasoningEffort: info.reasoning_effort || 'default' } : {}) });

// The order of user actions, not the completion order of network requests, wins.
let changes: Promise<unknown> = Promise.resolve();
export function serializeBotModelChange<T>(change: () => Promise<T>): Promise<T> {
  const work = changes.then(change, change);
  changes = work.catch(() => undefined);
  return work;
}

/** Adapt the official config.set deferred switch; never recreate sessions or composers. */
export class BotModelSync {
  private readonly states = new Map<string, State>();
  private readonly listeners = new Set<(route: BotModelRoute, session: string, status: BotModelSyncStatus) => void>();
  constructor(private readonly rpc: BotModelRpc) {}
  onChange(listener: (route: BotModelRoute, session: string, status: BotModelSyncStatus) => void) {
    this.listeners.add(listener); return () => { this.listeners.delete(listener); };
  }
  status(route: BotModelRoute, session: string): BotModelSyncStatus | undefined {
    const state = this.states.get(identity(route, session));
    return state ? { actual: { ...state.actual }, selectionId: state.selectionId,
      ...(state.pending ? { pending: { ...state.pending } } : {}), ...(state.error ? { error: state.error } : {}) } : undefined;
  }
  private publish(route: BotModelRoute, session: string) {
    const status = this.status(route, session);
    if (status) for (const listener of this.listeners) listener(route, session, status);
  }
  async info(route: BotModelRoute, session: string): Promise<Info> {
    // session.info is an event, not a callable method. activate reads an existing
    // runtime id without loading a new conversation or duplicating its transcript.
    const snapshot = await this.rpc(route, 'session.activate', { session_id: session, omit_messages: true }) as { info?: Info };
    if (!snapshot.info) throw new Error('Hermes 未返回 BOT 实际模型状态');
    return snapshot.info;
  }
  private async ready(route: BotModelRoute, session: string, info: Info): Promise<Info> {
    // Canonical owners intentionally keep idle agents lazy. Their official
    // client commits model picks through session.mutate, without an agent build.
    if (info.desktop_protocol === 'hermes-gateway-v1') return info;
    if (info.lazy !== true) return info;
    // The official lazy build must finish before switching: a late build otherwise replaces the pick.
    await this.rpc(route, 'process.list', { session_id: session });
    const deadline = Date.now() + 60_000;
    do {
      info = await this.info(route, session);
      if (info.lazy !== true) return info;
      await new Promise(resolve => setTimeout(resolve, 150));
    } while (Date.now() < deadline);
    throw new Error('BOT 模型仍在初始化，请刷新重试');
  }
  async switch(route: BotModelRoute, session: string, target: BotModelTarget, selectionId: string,
    confirmed = false, info?: Info): Promise<BotModelSwitchResult> {
    const previous = this.states.get(identity(route, session));
    let actual = previous?.actual || targetOf(info || {});
    try {
      info = await this.ready(route, session, info || await this.info(route, session));
      actual = previous?.pending ? previous.actual : targetOf(info);
      // Native --reasoning travels with the deferred model switch. Other tiers
      // and default are resolved from the profile already persisted by our caller.
      const effortFlag = /^(none|minimal|low|medium|high|xhigh|max|ultra)$/.test(target.reasoningEffort || '') ? ` --reasoning ${target.reasoningEffort}` : '';
      let result: BotModelSwitchResult;
      if (info.desktop_protocol === 'hermes-gateway-v1') {
        // Reuse the official client's revision fencing, retry identity and
        // atomic model+reasoning mutation. CLI flags are a legacy-only contract.
        // Our caller clears this model's config overrides for "default"; carry
        // Hermes' shared fallback so an older session pin cannot survive it.
        const effort = target.reasoningEffort === 'default' ? DEFAULT_REASONING_EFFORT : target.reasoningEffort;
        const reasoning = effort && (REASONING_EFFORT_VALUES as readonly string[]).includes(effort)
          ? effort : effort ? { enabled: true, effort } : undefined;
        const params = { session_id: session, payload: { model: target.model, provider: target.provider,
          ...(reasoning ? { reasoning } : {}) } };
        result = await this.rpc(route, 'session.model', params) as BotModelSwitchResult;
        if (confirmed && result.confirm_required && result.confirm) {
          result = await this.rpc(route, 'session.model', { ...params, confirm: result.confirm }) as BotModelSwitchResult;
        }
      } else {
        result = await this.rpc(route, 'config.set', { session_id: session, key: 'model',
          value: `${target.model} --provider ${target.provider} --session${effortFlag}`, ...(confirmed ? { confirm_expensive_model: true } : {}) }) as BotModelSwitchResult;
      }
      if (result.confirm_required) return result;
      const applied = !result.deferred && target.reasoningEffort !== undefined ? targetOf(await this.info(route, session)) : target;
      const state: State = { selectionId, actual: result.deferred ? actual : applied,
        turnStartedAt: Number(info.turn_started_at) || 0, ...(result.deferred ? { pending: target } : {}) };
      this.states.set(identity(route, session), state); this.publish(route, session);
      return result;
    } catch (error) {
      this.states.set(identity(route, session), { selectionId, actual, turnStartedAt: Number(info?.turn_started_at) || 0,
        ...(previous?.pending ? { pending: previous.pending } : {}), error: error instanceof Error ? error.message : String(error) });
      this.publish(route, session); throw error;
    }
  }
  stamp(route: BotModelRoute, session: string, selectionId: string) {
    const state = this.states.get(identity(route, session));
    if (state) { state.selectionId = selectionId; this.publish(route, session); }
  }
  async reconcile(route: BotModelRoute, session: string, target: BotModelTarget & { selectionId: string }, info?: Info) {
    const current = this.states.get(identity(route, session));
    if (current?.selectionId === target.selectionId && !current.error) return;
    info ??= await this.info(route, session);
    const actual = targetOf(info);
    // Opening an already aligned conversation is a read, not a model mutation.
    // Preserve pending turns and let the legacy lazy builder settle first.
    if (!current?.pending && (info.lazy !== true || info.desktop_protocol === 'hermes-gateway-v1')
      && actual.model === target.model && actual.provider === target.provider
      && (target.reasoningEffort === undefined || actual.reasoningEffort === target.reasoningEffort
        || (info.desktop_protocol === 'hermes-gateway-v1' && target.reasoningEffort === 'default'
          && actual.reasoningEffort === DEFAULT_REASONING_EFFORT))) {
      this.states.set(identity(route, session), { actual, selectionId: target.selectionId,
        turnStartedAt: Number(info.turn_started_at) || 0 });
      this.publish(route, session);
      return;
    }
    const result = await this.switch(route, session, target, target.selectionId, true, info);
    if (result.confirm_required) throw new Error('BOT 模型切换仍需确认，请在此 BOT 中重新选择');
  }
  decorate(route: BotModelRoute, session: string, info: Info): Info {
    const status = this.status(route, session);
    return status ? { ...info, ...(status.actual.model ? status.actual : {}),
      ...(status.actual.reasoningEffort !== undefined ? { reasoning_effort: status.actual.reasoningEffort === 'default' ? '' : status.actual.reasoningEffort } : {}), modelSync: status } : info;
  }
  event(route: BotModelRoute, event: { type: string; session_id?: string; payload?: unknown }) {
    const session = event.session_id;
    if (!session) return event;
    const state = this.states.get(identity(route, session));
    if (!state) return event;
    if (event.type === 'message.start' && state.pending) {
      // Native message.start precedes the turn's model swap. Wait for the
      // subsequent session.info commit/failure event; an immediate snapshot
      // would still report Hermes' optimistic pending target.
      state.nextTurn = true;
    }
    if (event.type === 'message.complete' && state.nextTurn && state.pending) {
      void this.info(route, session).then(info => {
        if (this.states.get(identity(route, session)) === state && state.pending) this.adopt(route, session, state, info, true);
      }).catch(() => undefined);
    }
    if (event.type === 'session.info' && event.payload && typeof event.payload === 'object') {
      const info = event.payload as Info;
      const nextTurn = state.nextTurn || (Number(info.turn_started_at) > state.turnStartedAt && info.running === true);
      if (!state.pending || nextTurn) this.adopt(route, session, state, info);
      return { ...event, payload: this.decorate(route, session, info) };
    }
    return event;
  }
  private adopt(route: BotModelRoute, session: string, state: State, info: Info, settled = false) {
    if (!info.model) return;
    const actual = targetOf(info);
    if (state.pending && (actual.model !== state.pending.model || actual.provider !== state.pending.provider)) {
      state.error = `模型切换未生效，当前仍为 ${actual.model}，请刷新重试`;
    }
    if (!state.error && state.pending?.reasoningEffort && state.pending.reasoningEffort !== 'default' && actual.reasoningEffort !== state.pending.reasoningEffort) {
      // A native model+reasoning switch emits model info first, effort info second.
      // Keep waiting through the intermediate event instead of publishing the old tier.
      if (!settled) {
        state.actual = { ...actual, reasoningEffort: state.actual.reasoningEffort };
        this.publish(route, session); return;
      }
      state.error = `推理档位未生效，当前为 ${actual.reasoningEffort || 'default'}，请刷新重试`;
    }
    state.actual = actual; delete state.pending; delete state.nextTurn;
    state.turnStartedAt = Number(info.turn_started_at) || state.turnStartedAt;
    this.publish(route, session);
  }
}
