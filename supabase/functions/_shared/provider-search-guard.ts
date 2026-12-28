// The current adapter reserves zero search calls. Never settle search usage as zero.
export function containsProviderSearch(
  response: Record<string, unknown>,
): boolean {
  return Array.isArray(response.output) &&
    response.output.some((item: unknown) =>
      typeof item === "object" && item !== null && "type" in item &&
      item.type === "web_search_call"
    );
}
