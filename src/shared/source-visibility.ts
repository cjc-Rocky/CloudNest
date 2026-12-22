/**
 * Folders shown in the browse views. null means every currently added source is on.
 * Toggling is immediate; the caller normalizes "all on" back to null so newly added
 * folders start enabled as well.
 */
export function toggleSourceVisibility(
  enabledIds: string[] | null,
  allSourceIds: string[],
  id: string,
  visible: boolean,
): string[] | null {
  if (!allSourceIds.includes(id)) {
    if (enabledIds === null) return null;
    const normalized = allSourceIds.filter((sourceId) => enabledIds.includes(sourceId));
    return normalized.length === allSourceIds.length ? null : normalized;
  }
  if (enabledIds === null && visible) return null;
  const current = new Set(enabledIds ?? allSourceIds);
  if (visible) current.add(id);
  else current.delete(id);
  const normalized = allSourceIds.filter((sourceId) => current.has(sourceId));
  return normalized.length === allSourceIds.length ? null : normalized;
}

export function isSourceVisible(enabledIds: string[] | null, id: string): boolean {
  return enabledIds === null || enabledIds.includes(id);
}
