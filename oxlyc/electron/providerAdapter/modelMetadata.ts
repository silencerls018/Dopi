import type { AdapterModelDraft, AdapterModeResult } from "./types";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function adapterModelMetadataForPromotion(input: {
  oldMeta: Record<string, unknown>;
  candidate: AdapterModelDraft;
  modeResults: AdapterModeResult[];
  runId: string;
  revisionId: string;
  updatedAt: string;
}): Record<string, unknown> {
  const verifiedModes = input.modeResults.filter((mode) => mode.state === "verified");
  const configuredModes = input.modeResults.filter((mode) => mode.state === "configured");
  const failedModes = input.modeResults.filter((mode) => mode.state === "failed");
  const oldAdapter = asRecord(input.oldMeta.adapter);
  const oldActiveRevision = typeof oldAdapter.activeRevision === "string" ? oldAdapter.activeRevision : undefined;
  if (verifiedModes.length === 0 && configuredModes.length === 0) {
    return {
      ...input.oldMeta,
      // Discoverable controls do not require buying a successful generation.
      ...(!oldActiveRevision && !oldAdapter.configuredRevision && input.candidate.parameters ? { parameters: input.candidate.parameters } : {}),
      adapter: {
        ...oldAdapter,
        state: "failed",
        runId: input.runId,
        ...(oldActiveRevision ? { activeRevision: oldActiveRevision } : {}),
        modes: input.modeResults,
        updatedAt: input.updatedAt,
      },
    };
  }

  const oldImageOptions = asRecord(input.oldMeta.imageOptions);
  const newlyVerifiedReference = [...verifiedModes, ...configuredModes].some((mode) => mode.taskKind === "image_edit");
  return {
    ...input.oldMeta,
    ...(input.candidate.fixedOutputCount ? { fixedOutputCount: input.candidate.fixedOutputCount } : {}),
    ...(input.candidate.parameters ? { parameters: input.candidate.parameters,
      ...(Array.isArray(input.oldMeta.parameterControls) ? { parameterControls: input.candidate.parameters } : {}),
    } : {}),
    ...(input.candidate.kind === "image"
      ? {
          imageOptions: {
            ...oldImageOptions,
            supportsReferenceImages: newlyVerifiedReference || oldImageOptions.supportsReferenceImages === true,
          },
        }
      : {}),
    adapter: {
      state: failedModes.length > 0 ? "partial" : verifiedModes.length > 0 ? "verified" : "configured",
      runId: input.runId,
      ...(verifiedModes.length > 0 ? { activeRevision: input.revisionId } : {}),
      configuredRevision: input.revisionId,
      parameterSources: [...new Set(input.candidate.modes.flatMap(mode => mode.sourceUrls))],
      modes: input.modeResults,
      updatedAt: input.updatedAt,
    },
  };
}
