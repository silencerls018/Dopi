import type { CrewPayload, CrewRole, Submission } from './crewDeliveryContract'
import type { CrewSources } from './crewPromptComposer'
import { digest, type CrewState } from './crewDeliveryStore'

type Binding = { submissionHash: string; directorHash?: string; actingHash?: string }
export type CrewDependencies = {
  directorVersions: Record<string, string>
  actingRevisions: Record<string, string>
  acting?: Binding
  cinematography?: Binding
}

/** Explanatory notes and source locators do not themselves replace authored scene facts. */
export function directorCreativeHash(payload: CrewPayload): string {
  return digest({ parentShotIds: payload.parentShotIds, contexts: payload.contexts, shotBriefs: payload.shotBriefs, units: payload.units, ...(payload.templateVersion ? { templateVersion: payload.templateVersion } : {}), ...(payload.coverageVersion ? { coverageVersion: payload.coverageVersion } : {}), ...(payload.continuityVersion ? { continuityVersion: payload.continuityVersion } : {}) })
}
const actingCreativeHash = (payload: CrewPayload) => digest(payload.events)
export function authoredPayloadHash(payload: CrewPayload): string {
  const { planVersion: _planVersion, actingRevision: _actingRevision, ...authored } = payload
  return digest(authored)
}

/** Preserve the exact accepted payloads; dependency equivalence is separate, auditable state. */
export function rememberCrewDependencies(state: CrewState, submittedRole?: CrewRole): void {
  const isNew = !state.dependencies
  const d = state.dependencies ??= { directorVersions: {}, actingRevisions: {} }
  const director = state.sources.director
  const acting = state.sources.acting
  if (director?.payload.planVersion) d.directorVersions[director.payload.planVersion] = directorCreativeHash(director.payload)
  if (acting) d.actingRevisions[String(acting.revision)] = actingCreativeHash(acting.payload)
  for (const role of ['acting', 'cinematography'] as const) {
    const submission = state.sources[role]
    if (!submission || (!isNew && submittedRole !== role)) continue
    const directorHash = submission.payload.planVersion ? d.directorVersions[submission.payload.planVersion] : undefined
    d[role] = {
      submissionHash: digest(submission.payload),
      ...(directorHash ? { directorHash } : {}),
      ...(role === 'cinematography' && submission.payload.actingRevision
        ? { actingHash: d.actingRevisions[String(submission.payload.actingRevision)] } : {}),
    }
  }
}

/** Only references proven equivalent by accepted content may bypass a version-only mismatch. */
export function crewCompositionSources(state: CrewState): CrewSources {
  const sources: CrewSources = { ...state.sources }
  const director = sources.director
  const acting = sources.acting
  for (const role of ['acting', 'cinematography'] as const) {
    const submission = sources[role]
    const binding = state.dependencies?.[role]
    if (!submission || !binding || binding.submissionHash !== digest(submission.payload)) continue
    const payload = { ...submission.payload }
    if (director && binding.directorHash === directorCreativeHash(director.payload)) payload.planVersion = director.payload.planVersion
    if (role === 'cinematography' && acting && binding.actingHash === actingCreativeHash(acting.payload)) payload.actingRevision = acting.revision
    sources[role] = { ...submission, payload }
  }
  return sources
}

/** Called only by the trusted convenience entry, inside the project serialization lock. */
export function prepareAutomaticSubmission(state: CrewState, input: Submission): Submission {
  const prior = state.sources[input.role]
  const payload = structuredClone(input.payload)
  if (input.role === 'director') {
    const facts = directorCreativeHash(payload)
    payload.planVersion = prior && directorCreativeHash(prior.payload) === facts
      ? prior.payload.planVersion : `plan-${facts.slice(0, 16)}`
  }
  return { role: input.role, revision: prior && digest(prior.payload) === digest(payload) ? prior.revision : (prior?.revision ?? 0) + 1, payload }
}
