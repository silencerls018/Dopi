/** Remove Oxlyc's old workflow block during profile sync. SOUL is identity only. */
export function stripManagedCrewRules(soul: string): string {
  return `${soul.replace(/\n?<!-- oxlyc-ai-crew-rules:start -->[\s\S]*?<!-- oxlyc-ai-crew-rules:end -->\n?/gu, '\n').trim()}\n`;
}
