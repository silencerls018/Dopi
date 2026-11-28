import type { CrewContractIssue } from './crewContractTypes';

export const DELIVERY_FIRST = 'delivery-first/v1' as const;
export function hasDeliveryFirstPolicy(body: unknown): boolean {
  return typeof body === 'string' && /^delivery_policy:\s*delivery-first\/v1\s*$/m.test(body);
}

// Explicit allowlist: unknown failures, identity, native receipts, source versions,
// missing output and inconsistent actual timing remain errors. Creative changes
// carry their own advisory codes, rather than weakening all contract failures.
const ADVISORY = new Set([
  'creative_difference', 'creative_style', 'duration_target_difference',
  'asset_reference_manifest', 'asset_reference_assets', 'asset_reference_shot_coverage',
  'video_unit_references_missing', 'video_unit_reference_unknown', 'video_unit_reference_inactive',
  'video_unit_asset_reference_missing', 'video_unit_reference_outside_active',
  'video_unit_reference_duplicate', 'video_unit_reference_line_format', 'video_unit_reference_description',
  'video_unit_voice_reference_missing', 'video_unit_voice_reference_format',
  'video_unit_scene_reference_missing',
  'video_unit_context_leak', 'video_unit_section_timing_not_local', 'video_prompt_context_required', 'video_section_unspecified',
  'video_generation_plan_required', 'unresolved_director_decision',
  'department_revision_required', 'handoff_status_decisions', 'handoff_decision_required',
  'handoff_professional_field', 'handoff_professional_language', 'handoff_camera_emotion_source',
]);
export function deliveryIssues(issues: CrewContractIssue[], enabled: boolean): CrewContractIssue[] {
  if (enabled) for (const issue of issues) {
    if (ADVISORY.has(issue.code) || issue.severity === 'warning') {
      issue.severity = 'warning';
      issue.autoRework = false;
    }
  }
  return issues.filter(issue => issue.severity !== 'warning');
}
export function asDeliveryWarnings(issues: CrewContractIssue[]): CrewContractIssue[] {
  return issues.map(issue => ({ ...issue, severity: 'warning', autoRework: false }));
}
