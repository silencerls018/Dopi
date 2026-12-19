import { createArchetypeMatcher } from "../shared/archetypeMatcher";
import { ARCHETYPE_IDENTIFIER_PATTERNS } from "./archetypeIdentifiers.generated";

// 主进程使用生成表，其中还包含供应商的执行变体名。
const match = createArchetypeMatcher(
  Object.entries(ARCHETYPE_IDENTIFIER_PATTERNS).map(([id, identifierPatterns]) => ({ id, identifierPatterns })),
);

export function archetypeIdForModel(modelKey?: string | null, modelAlias?: string | null): string | null {
  return match(modelKey, modelAlias)?.id ?? null;
}
