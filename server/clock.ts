import type { Millis } from '../shared/types';

/**
 * Where the server gets "now" from. Injected everywhere instead of calling Date.now()
 * directly, so tests and the seed can decide what time it is.
 */
export type Clock = () => Millis;

export interface SettableClock {
  now: Clock;
  set(time: Millis): void;
  advance(ms: number): void;
}

/** A clock that only moves when told to. Used by tests and to backdate seeded history. */
export function createSettableClock(start: Millis): SettableClock {
  let current = start;
  return {
    now: () => current,
    set(time) {
      current = time;
    },
    advance(ms) {
      current += ms;
    },
  };
}
