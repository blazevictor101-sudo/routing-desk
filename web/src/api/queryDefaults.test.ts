import { describe, expect, it } from 'vitest';
import { QUERY_DEFAULTS } from './queryDefaults';

describe('QUERY_DEFAULTS', () => {
  it("never waits for the browser's online flag: this is a localhost tool", () => {
    expect(QUERY_DEFAULTS.queries?.networkMode).toBe('always');
    expect(QUERY_DEFAULTS.mutations?.networkMode).toBe('always');
  });

  it('leaves retrying a failed read to the stream and the poll', () => {
    expect(QUERY_DEFAULTS.queries?.retry).toBe(false);
  });
});
