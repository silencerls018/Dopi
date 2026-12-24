import { isAssetReferenceTag } from "../shared/assetReferenceName";
import { CREATIVE_WORKFLOW } from "./creativeWorkflow";
import type { CrewBriefContract, CrewContractIssue, CrewKanbanTaskRow } from "./crewContractTypes";
import { DELIVERY_FIRST } from "./crewDeliveryPolicy";
import {
  embeddedJsonRecords,
  findNestedRecord,
  isRecord,
  parseObjectLike,
  report,
  stringArray,
  taskMetadata,
  text,
} from "./crewTaskRecords";
import type { VideoPromptReferenceAsset } from "./videoPromptPackage";

export function assetReferenceManifestRecord(task: CrewKanbanTaskRow): Record<string, unknown> | null {
  const metadata = taskMetadata(task);
  if (isRecord(metadata.asset_reference_manifest) && metadata.asset_reference_manifest.schema === "asset-reference-manifest/v1") {
    return metadata.asset_reference_manifest;
  }
  const result = parseObjectLike(task.result);
  if (result) {
    const brief = result.schema === "director-plan/v1" && isRecord(result.brief) ? result.brief : result;
    const briefManifest = brief.asset_reference_manifest;
    if (Array.isArray(briefManifest)) {
      return { schema: "asset-reference-manifest/v1", assets: briefManifest };
    }
    if (isRecord(briefManifest) && briefManifest.schema === "asset-reference-manifest/v1") {
      return briefManifest;
    }
    const found = findNestedRecord(result, (record) => record.schema === "asset-reference-manifest/v1");
    if (found) return found;
  }
  const body = String(task.body || "");
  for (const candidate of embeddedJsonRecords(body)) {
    const found = findNestedRecord(candidate, (record) => record.schema === "asset-reference-manifest/v1");
    if (found) return found;
  }
  // Some director runs persisted the canonical manifest as an exact,
  // human-readable projection in the final card instead of as JSON. Accept
  // only that bounded format; normalizeAssetReferenceManifest still applies
  // every identity, tag, type, shot and coverage check below.
  if (/asset-reference-manifest\/v1/u.test(body)) {
    const assets = body.split(/\r?\n/u).flatMap((line) => {
      const match = line.trim().match(
        /^-\s*asset_id:\s*([^|]+?)\s*\|\s*name:\s*([^|]+?)\s*\|\s*reference_tag:\s*([^|]+?)\s*\|\s*asset_type:\s*(character|scene|prop|staging)\s*\|\s*shot_ids:\s*\[([^\]]+)\]\s*$/u,
      );
      if (!match) return [];
      return [{
        asset_id: match[1].trim(),
        name: match[2].trim(),
        reference_tag: match[3].trim(),
        asset_type: match[4],
        shot_ids: match[5].split(",").map((value) => value.trim()).filter(Boolean),
      }];
    });
    if (assets.length > 0) return { schema: "asset-reference-manifest/v1", assets };
  }
  return null;
}

export function normalizeAssetReferenceManifest(
  task: CrewKanbanTaskRow,
  brief: CrewBriefContract,
  issues: CrewContractIssue[],
): VideoPromptReferenceAsset[] | null {
  const manifest = assetReferenceManifestRecord(task);
  if (!manifest) {
    if (brief.creative_workflow === CREATIVE_WORKFLOW) return [];
    report(
      issues,
      "asset_reference_manifest",
      "finalTask.body.asset_reference_manifest",
      "视频最终任务必须包含 asset-reference-manifest/v1；稳定 @标签在资产规划阶段确定",
      task.id,
    );
    return null;
  }
  if (!Array.isArray(manifest.assets) || manifest.assets.length === 0) {
    if (brief.creative_workflow === CREATIVE_WORKFLOW && Array.isArray(manifest.assets)) return [];
    report(issues, "asset_reference_assets", "finalTask.body.asset_reference_manifest.assets", "资产引用清单必须包含至少一个资产", task.id);
    return null;
  }
  const shotIds = new Set(brief.cut_plan.map((cut) => cut.cut_id));
  const assetIds = new Set<string>();
  const tags = new Set<string>();
  const coveredShots = new Set<string>();
  const assets: VideoPromptReferenceAsset[] = [];
  manifest.assets.forEach((raw, index) => {
    const path = `finalTask.body.asset_reference_manifest.assets[${index}]`;
    if (!isRecord(raw)) {
      report(issues, "asset_reference_entry", path, "资产引用项必须是对象", task.id);
      return;
    }
    const assetId = text(raw.asset_id);
    const name = text(raw.name);
    const referenceTag = text(raw.reference_tag);
    const assetType = text(raw.asset_type);
    const activeShotIds = stringArray(raw.shot_ids);
    if (!assetId || !name || !isAssetReferenceTag(referenceTag) || !new Set(["character", "scene", "prop", "staging"]).has(assetType) || !activeShotIds?.length) {
      report(
        issues,
        "asset_reference_entry",
        path,
        "每项必须包含 asset_id、name、合法 reference_tag、asset_type(character|scene|prop|staging) 和非空 shot_ids",
        task.id,
      );
      return;
    }
    if (referenceTag !== `@${name}`) {
      report(
        issues,
        "asset_reference_name_mismatch",
        `${path}.reference_tag`,
        `reference_tag 必须精确等于画布资产名称 @${name}；不得使用内部机器键`,
        task.id,
      );
      return;
    }
    if (assetIds.has(assetId) || tags.has(referenceTag)) {
      report(issues, "asset_reference_duplicate", path, "asset_id 与 reference_tag 在当前项目清单中必须唯一", task.id);
      return;
    }
    const unknownShots = activeShotIds.filter((shotId) => !shotIds.has(shotId));
    if (unknownShots.length > 0) {
      report(issues, "asset_reference_shots", `${path}.shot_ids`, `引用了 brief 中不存在的镜头：${unknownShots.join("、")}`, task.id);
      return;
    }
    assetIds.add(assetId);
    tags.add(referenceTag);
    activeShotIds.forEach((shotId) => coveredShots.add(shotId));
    assets.push({
      asset_id: assetId,
      name,
      reference_tag: referenceTag,
      asset_type: assetType as VideoPromptReferenceAsset["asset_type"],
      shot_ids: activeShotIds,
    });
  });
  const uncovered = [...shotIds].filter((shotId) => !coveredShots.has(shotId));
  if (uncovered.length > 0) {
    report(
      issues,
      "asset_reference_shot_coverage",
      "finalTask.body.asset_reference_manifest.assets",
      `每个镜头必须在资产规划阶段绑定至少一个美术资产；未覆盖：${uncovered.join("、")}`,
      task.id,
    );
  }
  return assets.length === manifest.assets.length && (uncovered.length === 0 || brief.delivery_policy === DELIVERY_FIRST) ? assets : null;
}
