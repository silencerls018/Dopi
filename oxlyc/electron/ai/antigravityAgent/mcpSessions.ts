import { QoderContinuousSessions } from '../qoderAgent/continuousSession';
import { nativeAccountNetworkKey } from '../nativeAccountNetwork';
import { antigravityMcpInstructions } from './mcpWorkspace';
import { runAntigravityMcp } from './mcpWorker';

export function createAntigravityMcpSessions(options: {
  runWorker?: typeof runAntigravityMcp; log?: (event: Record<string, unknown>) => void;
} = {}) {
  return new QoderContinuousSessions({ label: 'Antigravity',
    runWorker: (entry, input, emit) => (options.runWorker || runAntigravityMcp)(entry, input, emit),
    streamToolBatches: false,
    startBridge: async (tools, onCall, optionsForBridge) => {
      const { startAntigravityMcpBridge } = await import('./mcpBridge');
      return startAntigravityMcpBridge(tools, onCall, { ...optionsForBridge,
        onResource: operation => options.log?.({ event: 'mcp-resource', operation }),
      });
    },
    toolInstructions: antigravityMcpInstructions,
    runtimeKey: () => nativeAccountNetworkKey('antigravity'), log: options.log });
}
