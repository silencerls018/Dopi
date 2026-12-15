import { mintSpendGrant, revokeSpendGrant } from "./spendGrant";

// A price-bound grant is single use, including any retry. Discard it if the quote is stale.
export async function grantTaskSpend(payload: unknown) {
  const raw = (payload || {}) as { nodeIds?: unknown; maxAttemptsPerNode?: unknown; priceTicket?: unknown };
  const nodeIds = Array.isArray(raw.nodeIds) ? raw.nodeIds.map((id) => String(id)) : [];
  const maxAttemptsPerNode = typeof raw.maxAttemptsPerNode === "number" ? raw.maxAttemptsPerNode : undefined;
  const priceTicket = typeof raw.priceTicket === "string" ? raw.priceTicket : "";
  const grantId = mintSpendGrant({ nodeIds, maxAttemptsPerNode: priceTicket ? 1 : maxAttemptsPerNode || undefined });
  if (priceTicket) {
    try {
      const { bindTapnowPrice } = await import("./catalog/tapnowPricePreview");
      bindTapnowPrice(priceTicket, grantId, nodeIds);
    } catch (error) {
      revokeSpendGrant(grantId);
      throw error;
    }
  }
  return { grantId };
}
