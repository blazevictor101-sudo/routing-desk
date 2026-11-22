/** The load failure a region is showing, and which thing it was loading. */
export interface ShownLoadError {
  /** What was being loaded: a failure to load one task says nothing about the next. */
  scope: string | number;
  error: Error | null;
}

/**
 * What a region without data should show next. The query library clears its error the
 * moment a retry starts, so drawing the error straight from the query flashes
 * "Loading…" between one failure and the next. The last failure stays on screen until
 * data arrives, a newer failure replaces it, or the region moves on to something else.
 */
export function nextShownLoadError(
  shown: ShownLoadError,
  scope: string | number,
  error: Error | null,
  hasData: boolean,
): ShownLoadError {
  if (hasData) return { scope, error: null };
  if (error) return { scope, error };
  if (shown.scope !== scope) return { scope, error: null };
  return shown;
}
