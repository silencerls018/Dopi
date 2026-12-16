/** Older explicit covers used the project upload pipeline. Reference images are
 * deliberately excluded: those may have been picked from genuine project assets. */
export function legacyPromptCoverUrls(prompts: readonly { mediaUrl?: string; referenceImages?: { url: string }[] }[], projectPayload: unknown): Set<string> {
  let projectText: string | undefined;
  return new Set(prompts.flatMap((prompt) => {
    const url = prompt.mediaUrl;
    if (!url?.startsWith('oxlyc-local://asset/') || prompt.referenceImages?.some((image) => image.url === url)) return [];
    let relative: string;
    try { relative = decodeURIComponent(new URL(url).pathname.split('/').slice(2).join('/')); } catch { return []; }
    if (!relative.startsWith('assets/imported/')) return [];
    // Preserve real canvas/timeline references, including relative workspace paths.
    projectText ??= JSON.stringify(projectPayload ?? {});
    if (projectText.includes(url) || projectText.includes(relative)) return [];
    return [url];
  }));
}
