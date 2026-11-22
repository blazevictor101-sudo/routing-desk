import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mulberry32 } from './rng';
import { DEFAULT_SIMULATION, SimulatedEngine, pickLeastLoaded, plan } from './simulated';
import type { EnginePlan } from './simulated';
import type { EngineResult } from './types';

describe('mulberry32', () => {
  it('produces the same sequence for the same seed', () => {
    const first = mulberry32(7);
    const second = mulberry32(7);

    expect([first(), first(), first()]).toEqual([second(), second(), second()]);
  });

  it('stays within [0, 1)', () => {
    const rng = mulberry32(123);
    for (let draw = 0; draw < 10_000; draw += 1) {
      const value = rng();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

describe('plan', () => {
  it('follows the scripted scenarios exactly, without consulting the rng', () => {
    const rng = vi.fn(() => 0.5);

    expect(plan('quick_match', rng, DEFAULT_SIMULATION)).toEqual({ delayMs: 2_000, kind: 'match' });
    expect(plan('slow_match', rng, DEFAULT_SIMULATION)).toEqual({ delayMs: 30_000, kind: 'match' });
    expect(plan('no_match', rng, DEFAULT_SIMULATION)).toEqual({ delayMs: 6_000, kind: 'no_match' });
    expect(plan('never', rng, DEFAULT_SIMULATION).delayMs).toBeNull();
    expect(rng).not.toHaveBeenCalled();
  });

  it('puts a slow_match answer past the overdue line', () => {
    const delayMs = plan('slow_match', Math.random, DEFAULT_SIMULATION).delayMs;

    expect(delayMs).toBeGreaterThan(DEFAULT_SIMULATION.usualMaxMs);
  });

  describe('realistic, over 10,000 seeded draws', () => {
    const DRAWS = 10_000;
    const rng = mulberry32(20_261_121);
    const plans: EnginePlan[] = [];
    for (let draw = 0; draw < DRAWS; draw += 1) {
      plans.push(plan('realistic', rng, DEFAULT_SIMULATION));
    }
    const answeredDelays = plans.flatMap((planned) =>
      planned.delayMs === null ? [] : [planned.delayMs],
    );
    const slowDelays = answeredDelays.filter((delayMs) => delayMs >= DEFAULT_SIMULATION.usualMaxMs);
    const noMatches = plans.filter(
      (planned) => planned.delayMs !== null && planned.kind === 'no_match',
    );

    it('never answers about 20% of the time', () => {
      const hangShare = (DRAWS - answeredDelays.length) / DRAWS;

      expect(hangShare).toBeGreaterThan(0.18);
      expect(hangShare).toBeLessThan(0.22);
    });

    it('answers no sooner than 5 s and no later than 45 s', () => {
      expect(Math.min(...answeredDelays)).toBeGreaterThanOrEqual(5_000);
      expect(Math.max(...answeredDelays)).toBeLessThan(45_000);
    });

    it('answers about 10% of the time in the slow tail, after the usual window', () => {
      const slowShare = slowDelays.length / answeredDelays.length;

      expect(slowShare).toBeGreaterThan(0.08);
      expect(slowShare).toBeLessThan(0.12);
      expect(Math.min(...slowDelays)).toBeGreaterThanOrEqual(20_000);
    });

    it('spreads its answers across the whole window rather than bunching them', () => {
      const usualDelays = answeredDelays.filter((delayMs) => delayMs < 20_000);

      expect(usualDelays.some((delayMs) => delayMs < 6_000)).toBe(true);
      expect(usualDelays.some((delayMs) => delayMs > 19_000)).toBe(true);
      expect(slowDelays.some((delayMs) => delayMs > 44_000)).toBe(true);
    });

    it('answers "no match" about 10% of the time', () => {
      const noMatchShare = noMatches.length / answeredDelays.length;

      expect(noMatchShare).toBeGreaterThan(0.08);
      expect(noMatchShare).toBeLessThan(0.12);
    });
  });

  it('takes its rates and windows from the options it is given', () => {
    const rng = mulberry32(5);
    const alwaysHangs = { ...DEFAULT_SIMULATION, hangRate: 1 };
    const neverSlowNeverHangs = {
      ...DEFAULT_SIMULATION,
      hangRate: 0,
      slowTailRate: 0,
      noMatchRate: 0,
      usualMinMs: 100,
      usualMaxMs: 200,
    };

    for (let draw = 0; draw < 200; draw += 1) {
      expect(plan('realistic', rng, alwaysHangs).delayMs).toBeNull();

      const planned = plan('realistic', rng, neverSlowNeverHangs);
      expect(planned.kind).toBe('match');
      expect(planned.delayMs).toBeGreaterThanOrEqual(100);
      expect(planned.delayMs).toBeLessThan(200);
    }
  });
});

describe('pickLeastLoaded', () => {
  const loads = new Map([
    [1, 2],
    [2, 0],
    [3, 0],
    [4, 5],
  ]);
  const loadOf = (contributorId: number): number => loads.get(contributorId) ?? 0;

  it('picks the candidate with the lowest load', () => {
    expect(pickLeastLoaded([1, 2, 4], loadOf, () => 0.5)).toBe(2);
  });

  it('breaks a tie with the rng', () => {
    expect(pickLeastLoaded([1, 2, 3, 4], loadOf, () => 0)).toBe(2);
    expect(pickLeastLoaded([1, 2, 3, 4], loadOf, () => 0.99)).toBe(3);
  });

  it('picks nobody when there are no candidates', () => {
    expect(pickLeastLoaded([], loadOf, () => 0.5)).toBeUndefined();
  });
});

// The only tests that use fake timers: this is the setTimeout wrapper itself.
describe('SimulatedEngine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers a quick_match request after two seconds, and not before', () => {
    const engine = new SimulatedEngine(() => 0, { rng: mulberry32(1) });
    const results: EngineResult[] = [];

    engine.route({ requestId: 1, candidateIds: [7], scenario: 'quick_match' }, (result) =>
      results.push(result),
    );

    vi.advanceTimersByTime(1_999);
    expect(results).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(results).toEqual([{ kind: 'match', contributorId: 7 }]);
  });

  it('chooses by the load contributors have when the answer is due, not when the request arrived', () => {
    const loads = new Map([
      [1, 0],
      [2, 3],
    ]);
    const engine = new SimulatedEngine((contributorId) => loads.get(contributorId) ?? 0, {
      rng: mulberry32(1),
    });
    const results: EngineResult[] = [];

    engine.route({ requestId: 1, candidateIds: [1, 2], scenario: 'quick_match' }, (result) =>
      results.push(result),
    );
    // While the engine is "thinking", contributor 1 takes on more work than contributor 2.
    loads.set(1, 9);
    vi.advanceTimersByTime(2_000);

    expect(results).toEqual([{ kind: 'match', contributorId: 2 }]);
  });

  it('answers "no match" after six seconds in the no_match scenario', () => {
    const engine = new SimulatedEngine(() => 0);
    const results: EngineResult[] = [];

    engine.route({ requestId: 1, candidateIds: [7], scenario: 'no_match' }, (result) =>
      results.push(result),
    );
    vi.advanceTimersByTime(6_000);

    expect(results).toEqual([{ kind: 'no_match' }]);
  });

  it('never calls back in the never scenario', () => {
    const engine = new SimulatedEngine(() => 0);
    const onResult = vi.fn();

    engine.route({ requestId: 1, candidateIds: [7], scenario: 'never' }, onResult);
    vi.advanceTimersByTime(24 * 60 * 60 * 1_000);

    expect(onResult).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses the timing it was constructed with', () => {
    const engine = new SimulatedEngine(() => 0, {
      rng: mulberry32(3),
      hangRate: 0,
      slowTailRate: 0,
      noMatchRate: 0,
      usualMinMs: 10,
      usualMaxMs: 20,
    });
    const onResult = vi.fn();

    engine.route({ requestId: 1, candidateIds: [7], scenario: 'realistic' }, onResult);
    vi.advanceTimersByTime(9);
    expect(onResult).not.toHaveBeenCalled();
    vi.advanceTimersByTime(11);

    expect(onResult).toHaveBeenCalledWith({ kind: 'match', contributorId: 7 });
  });
});
