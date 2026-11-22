import { describe, expect, it } from 'vitest';
import { nextShownLoadError } from './loadError';

describe('nextShownLoadError', () => {
  const failure = new Error('The server could not be reached.');
  const nothing = { scope: 'desk', error: null };

  it('shows a failure when it happens', () => {
    expect(nextShownLoadError(nothing, 'desk', failure, false)).toEqual({ scope: 'desk', error: failure });
  });

  it('keeps the last failure on screen while the retry is in flight', () => {
    // The query library clears its error the moment a refetch starts.
    const shown = { scope: 'desk', error: failure };
    expect(nextShownLoadError(shown, 'desk', null, false)).toBe(shown);
  });

  it('replaces it with the next failure', () => {
    const later = new Error('The server gave an unexpected answer (HTTP 502).');
    const shown = { scope: 'desk', error: failure };
    expect(nextShownLoadError(shown, 'desk', later, false).error).toBe(later);
  });

  it('drops it once data arrives', () => {
    const shown = { scope: 'desk', error: failure };
    expect(nextShownLoadError(shown, 'desk', null, true).error).toBeNull();
  });

  it("does not carry one task's failure over to the next task", () => {
    const shown = { scope: 12, error: failure };
    expect(nextShownLoadError(shown, 13, null, false)).toEqual({ scope: 13, error: null });
  });
});
