import { sourceText } from '../i18n/uiText'
/** Opt-in for new bilingual crew assignments; historical cards keep their contract. */
export const PROFESSIONAL_LANGUAGE_MARKER = /^\s*professional_language:\s*zh-CN\+en\s*$/m;

// Formatting is not evidence of meaning. Reject only explicit empty/placeholder
// answers here; artistic adequacy belongs to the director, not a bilingual regex.
const PLACEHOLDER = /^(?:待定|待补充|略|tbd|todo)[。.!！]?$/i;

export type ProfessionalLanguageIssue = { path: string; message: string };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** Checks explicit professional answers, not whether the creative choice is good. */
export function professionalHandoffIssues(
  body: string | null | undefined,
  role: string,
  result: Record<string, unknown>,
): ProfessionalLanguageIssue[] {
  if (!PROFESSIONAL_LANGUAGE_MARKER.test(body || "") || result.status !== "complete") return [];
  const issues: ProfessionalLanguageIssue[] = [];
  function requireAnswer(path: string, paired = true): void {
    const value = path.replace(/\[(\d+)\]/g, ".$1").split(".").reduce<unknown>((current, key) => record(current)[key]
      ?? (Array.isArray(current) ? current[Number(key)] : undefined), result);
    if (typeof value !== "string" || !value.trim() || PLACEHOLDER.test(value.trim())) {
      issues.push({ path, message: paired
        ? sourceText('provideSpecificProfessionalDetailNotEmptyOrPlaceholder')
        : sourceText('explainTheSourceAndRationaleOfTheAspect') });
    }
  }
  const cuts = Array.isArray(result.cuts) ? result.cuts : [];
  if (role === "cinematographer") {
    for (const path of ["camera.aspect_ratio", "camera.composition", "camera.movement", "optics.diagonal_fov", "focus_depth"]) requireAnswer(path);
    requireAnswer("camera.aspect_ratio_basis", false);
    cuts.forEach((_, index) => {
      for (const field of ["camera.framing", "camera.movement", "movement_rationale"]) requireAnswer(`cuts[${index}].${field}`);
    });
  } else if (role === "gaffer") {
    for (const path of ["motivation", "key_direction", "quality_contrast", "exposure", "color_temperature"]) requireAnswer(path);
    cuts.forEach((_, index) => {
      for (const field of ["key_direction", "exposure"]) requireAnswer(`cuts[${index}].${field}`);
    });
    const assessments = Array.isArray(result.dramatic_change_assessments) ? result.dramatic_change_assessments : [];
    assessments.forEach((_, index) => {
      for (const field of ["reason", "motivated_source", "visible_change"]) requireAnswer(`dramatic_change_assessments[${index}].${field}`);
    });
  }
  return issues;
}
