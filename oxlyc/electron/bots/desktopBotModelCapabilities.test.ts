import { afterEach, expect, it, vi } from 'vitest';
import { catalogModelCapabilities, gatewayModelCapabilities, nativeBotModelCapabilities, isBotEffortSupported } from './desktopBotModelCapabilities';

vi.mock('../settings/settingsRoot', () => ({ getSettingsRoot: () => '/isolated-settings' }));
const state = vi.hoisted(() => ({ enabled: true, running: true }));
vi.mock('../jsonFile', () => ({ readJsonFile: () => ({ enabled: state.enabled, model: 'gemini-test-high' }) }));
vi.mock('../ai/antigravityAgent/service', () => ({ getAntigravityAgentStatus: vi.fn(async () => ({ installed: true, loggedIn: true, enabled: true, running: state.running, model: 'gemini-test-high' })) }));
vi.mock('../ai/workbuddyAgent/service', () => ({ getWorkBuddyAgentStatus: vi.fn(async () => ({ installed: true, loggedIn: true, enabled: true, running: state.running, model: 'hy-preview', reasoningEfforts: ['low', 'medium', 'high'] })) }));
vi.mock('../ai/qoderAgent/service', () => ({ getQoderAgentStatus: vi.fn(async () => ({ installed: true, loggedIn: true, enabled: true, running: state.running, model: 'Qwen-test', reasoningEfforts: ['low', 'high'] })) }));
vi.mock('../ai/codexAgent/service', () => ({ getCodexAgentStatus: vi.fn(async () => ({ installed: true, loggedIn: true, enabled: true, running: state.running, model: '', modelOptions: [{ id: 'default-model', isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'high' }, { reasoningEffort: 'xhigh' }] }] })) }));
afterEach(() => { state.enabled = true; state.running = true; });

it('distinguishes unknown, unsupported and explicitly reported reasoning capabilities', () => {
  expect(catalogModelCapabilities({})).toEqual({});
  expect(catalogModelCapabilities({ supported_parameters: ['temperature'] })).toEqual({ reasoning: false });
  const caps = catalogModelCapabilities({ supported_parameters: ['reasoning'], reasoning: { mandatory: true, supported_efforts: ['high', 'max', 'BAD VALUE', 'high'] } });
  expect(caps).toEqual({ reasoning: true, can_disable_reasoning: false, efforts: ['high', 'max'] });
  expect(isBotEffortSupported(caps, 'none')).toBe(false);
  expect(isBotEffortSupported(caps, 'high')).toBe(true);
  expect(isBotEffortSupported({}, 'ultra')).toBe(true);
  expect(isBotEffortSupported({ reasoning: true, efforts: ['high'], can_disable_reasoning: true }, 'none')).toBe(true);
});
it('reads capabilities only from the matching provider instead of another account serving the same model id', () => {
  const options = { providers: [{ slug: 'other', models: ['same'], capabilities: { same: { reasoning: false } } }, { slug: 'custom:mine', capabilities: { same: { reasoning: true, can_disable_reasoning: false } } }] };
  expect(gatewayModelCapabilities(options, 'mine', 'Mine', 'same')).toEqual({ reasoning: true, can_disable_reasoning: false });
  expect(gatewayModelCapabilities(options, 'missing', 'Missing', 'same')).toEqual({});
});
it('uses the installed client inventories and leaves Gemini thinking in the model choice', async () => {
  const gemini = await nativeBotModelCapabilities('antigravity-agent');
  expect(gemini).toEqual({ available: true, reasoningMode: 'model', actualModel: 'gemini-test-high' });
  expect(isBotEffortSupported(gemini!, 'high')).toBe(false);
  expect(await nativeBotModelCapabilities('workbuddy-agent')).toMatchObject({ actualModel: 'hy-preview', efforts: ['low', 'medium', 'high'] });
  expect(await nativeBotModelCapabilities('qoder-agent')).toMatchObject({ actualModel: 'Qwen-test', efforts: ['low', 'high'] });
  expect(await nativeBotModelCapabilities('codex-agent')).toMatchObject({ actualModel: 'default-model', efforts: ['high', 'xhigh'] });
  expect(await nativeBotModelCapabilities('custom-vendor')).toBeNull();
});
it('requires an enabled, running backend rather than just a remembered installation or model', async () => {
  state.enabled = false;
  expect(await nativeBotModelCapabilities('workbuddy-agent')).toEqual({ available: false });
  state.enabled = true; state.running = false;
  expect(await nativeBotModelCapabilities('qoder-agent')).toMatchObject({ available: false });
  expect(await nativeBotModelCapabilities('workbuddy-agent')).toMatchObject({ available: false });
});
it('prioritizes account identity over identical display names and avoids borrowing another managed account capability', () => {
  const options = { providers: [
    { slug: 'custom:oxlyc-bot-a', name: 'Same vendor', capabilities: { same: { reasoning: false } } },
    { slug: 'custom:oxlyc-bot-b', name: 'Same vendor', capabilities: { same: { reasoning: true, efforts: ['adaptive-next'] } } },
  ] };
  expect(gatewayModelCapabilities(options, 'b', 'Same vendor', 'same', 'custom:oxlyc-bot-b')).toEqual({ reasoning: true, efforts: ['adaptive-next'] });
  expect(gatewayModelCapabilities(options, 'missing', 'Same vendor', 'same', 'custom:oxlyc-bot-missing')).toEqual({});
});
