import type { FinalVideoPromptPackage } from "./videoPromptPackage";
import type { ActorBlockingPlan } from './actorBlocking';

export const CREW_DEPARTMENTS = ["cinematographer", "gaffer", "production-designer"] as const;
export const VIDEO_FINAL_HANDOFF_DEPARTMENTS = ["cinematographer", "gaffer"] as const;

export type CrewDepartment = (typeof CREW_DEPARTMENTS)[number];
export type CrewTaskKind = "video_prompt" | "image_generation" | "image_edit" | "asset_design";

// Structural superset of PromptExportKanbanTask; callers may enrich Hermes rows.
export type CrewKanbanTaskRow = {
  id: string;
  title?: string;
  body?: string | null;
  assignee?: string | null;
  status?: string;
  result?: string | null;
  session_id?: string | null;
  project_id?: string | null;
  created_by?: string | null;
  workspace_kind?: string | null;
  workspace_path?: string | null;
  completed_at?: number | null;
  parents?: readonly string[] | null;
  parent_ids?: readonly string[] | null;
  metadata?: unknown;
  completion_metadata?: unknown;
  latest_run?: CrewKanbanRunRow | null;
  runs?: readonly CrewKanbanRunRow[] | null;
  stage?: unknown;
  crew_brief?: unknown;
};

export type CrewKanbanRunRow = {
  profile?: unknown;
  status?: unknown;
  outcome?: unknown;
  metadata?: unknown;
};

export type CrewKanbanTaskLink = { parent_id?: string; child_id?: string; parentId?: string; childId?: string };
export type CrewContractIssueCategory = "content" | "contract" | "system";

export type CrewContractIssue = {
  severity?: 'error' | 'warning';
  code: string;
  path: string;
  message: string;
  taskId?: string;
  /** Machine-readable diagnosis used by the rework gate and the UI. */
  category?: CrewContractIssueCategory;
  expected?: string;
  actual?: string;
  repairScope?: string[];
  autoRework?: boolean;
};
export type CrewCutContract = {
  [key: string]: unknown;
  cut_id: string;
  duration: unknown;
  audible_speaker?: string;
  audible_speakers?: string[];
  director_shot_id?: string;
  segment_index?: unknown;
  segment_count?: unknown;
};

export type CrewPerformanceBlock = {
  cut_id?: string;
  block_id: string;
  kind: "dialogue" | "acting" | "listener_reaction" | "movement" | "hold";
  start_seconds: unknown;
  end_seconds: unknown;
  participants: string[];
  audible_speaker: string;
  text?: string;
  timing_unit?: "han_characters" | "words" | "timed_source_seconds";
  spoken_units?: unknown;
  units_per_second?: unknown;
  performance_padding_seconds?: unknown;
  cut_forbidden?: boolean;
};

export type CrewActingCharacter = {
  name: string;
  master_profile: string;
  scene_objective: string;
  obstacle_stakes: string;
  strategy_and_visible_beats: string[];
  subtext: string;
  body_breath_business: string;
  eye_life_listening: string;
  voice_identity: string;
  spatial_relationship: string;
  state_inertia: string;
};

export type CrewActingDirection = {
  schema: "acting-direction-handoff/v2";
  status: "complete" | "not_applicable";
  not_applicable_reason: string;
  characters: CrewActingCharacter[];
  ensemble_reaction_chain: string[];
  timing_constraints: string[];
  performance_scale_score: number;
  quality_check_passed: boolean;
  risks: string[];
};

export type CrewCoveragePlanItem = {
  coverage_id: string;
  start_seconds: unknown;
  end_seconds: unknown;
  visual_subjects: string[];
  audible_speaker: string;
  must_see: string[];
  must_hear: string[];
};

export type CrewDirectorShot = {
  shot_id: string;
  start_seconds: unknown;
  end_seconds: unknown;
  coverage_ids: string[];
  emotional_pressure: string;
  audience_effect: string;
  visible_beat_change: string;
  camera_design_request: "design_movement_from_emotion";
  must_see_requirements: CrewMustSeeRequirement[];
};

export type CrewMustSeeRequirement = {
  requirement_id: string;
  time_range: string;
  subject: string;
  dramatic_information: string;
  observable_evidence: string;
  required_readability: "relationship" | "full_body_action" | "posture" | "gesture_prop" | "facial_expression" | "eye_detail";
};

export type CrewLightingBeat = {
  lighting_beat_id: string;
  time_range: string;
  dramatic_event: string;
  dramatic_purpose: string;
};

type CrewBriefBase = {
  brief_id: string;
  brief_hash: string;
  task_kind: CrewTaskKind;
  format_mode: "single_continuous_take" | "controlled_multi_shot_sequence" | "still_image" | "asset_spec";
  total_duration: unknown;
  performance_required?: boolean;
  required_departments: CrewDepartment[];
  cut_plan: CrewCutContract[];
};

export type CrewBriefV3Contract = CrewBriefBase & {
  schema: "crew-brief/v3";
  delivery_policy?: 'delivery-first/v1';
  creative_workflow?: string;
  timing_owner?: string;
  /** Requested clip preference; never a cap on the complete authored action. */
  target_duration_seconds?: number;
  /** Director-authored scene/reference/environment/sound/space columns. */
  prompt_template?: Record<string, unknown>;
  prompt_template_required?: boolean;
  prompt_plan?: Record<string, unknown>;
  blocking_plan?: ActorBlockingPlan;
  /** Explicit non-physical voice sources; off-camera actors still need blocking. */
  audio_only_speakers?: string[];
  acting_direction?: CrewActingDirection;
  performance_blocks: CrewPerformanceBlock[];
  coverage_plan: CrewCoveragePlanItem[];
  director_shot_plan: CrewDirectorShot[];
  lighting_beats: CrewLightingBeat[];
};

export type CrewBriefContract = CrewBriefV3Contract;

export type CrewFinalPromptPayload = {
  schema: "final-prompt/v1";
  script_title: string;
  first_actor: string;
  prompt: string;
};

export type CrewFinalPayload = CrewFinalPromptPayload | FinalVideoPromptPackage;

export type ValidatedCrewFinalTask = {
  finalTask: CrewKanbanTaskRow;
  parentTasks: CrewKanbanTaskRow[];
  parentTaskIds: string[];
  brief: CrewBriefContract;
  handoffs: Partial<Record<CrewDepartment, Record<string, unknown>>>;
  finalPayload: CrewFinalPayload;
  metadata: Record<string, unknown>;
};

export type CrewContractValidationResult =
  | { ok: true; issues: CrewContractIssue[]; value: ValidatedCrewFinalTask }
  | { ok: false; issues: CrewContractIssue[] };

export type ValidateCrewFinalTaskInput = {
  finalTaskId: string;
  tasks: readonly CrewKanbanTaskRow[];
  links?: readonly CrewKanbanTaskLink[];
};
