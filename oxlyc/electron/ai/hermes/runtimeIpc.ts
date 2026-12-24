import { ipcMain } from "electron";
import { HermesClient } from "./client";
import { detectHermesFeatureSupport } from "./client";
import { readHermesConnectionConfig } from "./connectionConfig";
import { HermesClientError, type HermesProbeResult } from "./types";
import { checkHermesRuntimeUpdate, explainHermesUpdateError, installHermesRuntimeUpdate, type HermesRuntimeUpdateCheck } from './runtimeUpdate'
import { DEFAULT_PORTABLE_RUNTIME_SOURCE, type PortableRuntimeSource, type PortableRuntimeStatus } from '../../shared/portableRuntime';
import { explainPortableRuntimeError, missingRuntimeHint, parsePortableRuntimeSource, portableSourceFailure } from './portable/config';
import { formatPortableRuntimeError } from './portable/diagnostics';
import type { HermesRuntimeUpdateEvent } from './runtimeUpdate';
import { normalizeHermesUpdateChannel, type HermesUpdateChannel } from './runtimeUpdateChannels'

export type HermesRuntimeProbeDto = {
  status: "ready" | "unconfigured" | "unavailable" | "incompatible";
  version?: string;
  model?: string;
  issues: string[];
  details?: string;
  features?: ReturnType<typeof detectHermesFeatureSupport>;
};

export type HermesRuntimeProbeService = {
  probe: () => Promise<HermesProbeResult>;
  openWebapp?: (projectId: string) => Promise<void>;
};

function defaultService(): HermesRuntimeProbeService {
  return {
    probe: async () => {
      const config = readHermesConnectionConfig();
      return new HermesClient(config).probe();
    },
  };
}

function sanitizedProbe(result: HermesProbeResult): HermesRuntimeProbeDto {
  return {
    status: result.compatibility.compatible ? "ready" : "incompatible",
    version: result.health.version,
    model: result.capabilities.model,
    issues: result.compatibility.issues.slice(0, 8),
    features: detectHermesFeatureSupport(result.capabilities),
  };
}

function failedProbe(error: unknown): HermesRuntimeProbeDto {
  if (error instanceof HermesClientError && error.code === "invalid-config") {
    return { status: "unconfigured", issues: [error.message], details: formatPortableRuntimeError(error) };
  }
  if (error instanceof HermesClientError && error.code === "incompatible") {
    return { status: "incompatible", issues: [error.message], details: formatPortableRuntimeError(error) };
  }
  const message = missingRuntimeHint(error) ?? (error instanceof Error ? error.message : "Hermes runtime is unavailable");
  return { status: "unavailable", issues: [message], details: formatPortableRuntimeError(error) };
}

export type PortableRuntimeIpcService = {
  enabled(): boolean;
  status(): PortableRuntimeStatus;
  setSource(source: PortableRuntimeSource): Promise<PortableRuntimeStatus>;
  prepare(repair?: boolean): Promise<{ ok: boolean; error?: string }>;
  checkUpdate(channel?: HermesUpdateChannel): Promise<HermesRuntimeUpdateCheck>;
  installUpdate(emit: (event: HermesRuntimeUpdateEvent) => void, channel?: HermesUpdateChannel): Promise<{ ok: boolean; version?: string; error?: string }>;
};

export function registerHermesRuntimeIpc(service: HermesRuntimeProbeService = defaultService(), portable?: PortableRuntimeIpcService): void {
  ipcMain.handle('oxlyc:hermes:webapp:open', async (_event, projectId: unknown) => {
    if (typeof projectId !== 'string' || !projectId || !service.openWebapp) throw Error('请先打开 DOPI 项目画布。');
    try { await service.openWebapp(projectId); }
    catch (error) {
      const hint = missingRuntimeHint(error);
      if (!hint) throw error;
      throw new Error(hint, { cause: error });
    }
  });
  ipcMain.handle('oxlyc:hermes:portable:status', () => portable?.status() ?? { enabled: false, phase: 'missing' });
  ipcMain.handle('oxlyc:hermes:portable:source', (_event, source: unknown) => {
    if (!portable?.enabled()) throw Error('PORTABLE_RUNTIME_UNAVAILABLE');
    return portable.setSource(parsePortableRuntimeSource(source));
  });
  for (const repair of [false, true]) {
    ipcMain.handle('oxlyc:hermes:portable:' + (repair ? 'repair' : 'prepare'), () => {
      if (!portable?.enabled()) throw Error('PORTABLE_RUNTIME_UNAVAILABLE');
      return portable.prepare(repair);
    });
  }
  ipcMain.handle("oxlyc:hermes:probe", async () => {
    try {
      return sanitizedProbe(await service.probe());
    } catch (error) {
      return failedProbe(error);
    }
  });
  ipcMain.handle('oxlyc:hermes:update:check', async (_event, channel: unknown) => {
    const requested = normalizeHermesUpdateChannel(channel)
    try {
      if (portable?.enabled()) return await portable.checkUpdate(requested)
      return await checkHermesRuntimeUpdate(requested)
    } catch (caught) {
      const stablePortable = requested === 'stable' && portable?.enabled() ? portable : undefined
      const sourceConflict = stablePortable && caught instanceof Error
        && ['RUNTIME_DOWNGRADE_REJECTED', 'RUNTIME_CNB_REQUIRED'].includes(caught.message)
      return {
        channel: requested,
        available: false,
        currentVersion: '',
        latestVersion: '',
        currentSha: '',
        latestSha: '',
        source: stablePortable ? stablePortable.status().source ?? DEFAULT_PORTABLE_RUNTIME_SOURCE : 'github',
        error: sourceConflict || portableSourceFailure(caught) ? explainPortableRuntimeError(caught) : explainHermesUpdateError(caught),
      }
    }
  });
  ipcMain.handle('oxlyc:hermes:update:install', async (event, target: HermesRuntimeUpdateCheck) => {
    const emit = (payload: HermesRuntimeUpdateEvent): void => {
      if (!event.sender.isDestroyed()) event.sender.send('oxlyc:hermes:update:event', payload);
    };
    // Main selects signed stable or an authenticated official-source build.
    // Renderer URLs, proposed SHAs and missing-state claims have no authority.
    if (portable?.enabled()) return portable.installUpdate(emit, normalizeHermesUpdateChannel(target?.channel));
    return installHermesRuntimeUpdate(target, emit);
  });
}
