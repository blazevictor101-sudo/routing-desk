import { useState } from 'react';
import { nextShownLoadError } from '../lib/loadError';
import type { ShownLoadError } from '../lib/loadError';

/**
 * The error to hand to LoadState for a region that has no data: the query's own error,
 * held on screen while a retry is in flight (see nextShownLoadError).
 */
export function useShownLoadError(
  scope: string | number,
  error: Error | null,
  hasData: boolean,
): Error | null {
  const [shown, setShown] = useState<ShownLoadError>({ scope, error: null });
  const next = nextShownLoadError(shown, scope, error, hasData);
  // Updated during render rather than in an effect, so no frame is drawn with the
  // previous answer. The comparison is by value, so this settles after one pass.
  if (next.scope !== shown.scope || next.error !== shown.error) setShown(next);
  return next.error;
}
