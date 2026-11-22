/**
 * The production stand-in for a real routing engine (DESIGN.md section 5).
 *
 * It is split in two so the interesting part can be tested without waiting: plan() is a
 * pure function that decides when — or whether — a request is answered, and
 * SimulatedEngine is a thin setTimeout wrapper around it.
 */
import type { EngineScenario, Id } from '../../shared/types';
import type { Rng } from './rng';
import type { EngineRequest, EngineResult, RoutingEngine } from './types';

export interface SimulationOptions {
  /** The engine's usual response window. */
  usualMinMs: number;
  usualMaxMs: number;
  /** Share of realistic requests that are never answered. */
  hangRate: number;
  /** Share of realistic answers that arrive after the usual window instead of inside it. */
  slowTailRate: number;
  /** The latest a slow answer can arrive. */
  slowTailMaxMs: number;
  /** Share of realistic answers that are "no match". */
  noMatchRate: number;
}

export const DEFAULT_SIMULATION: SimulationOptions = {
  usualMinMs: 5_000,
  usualMaxMs: 20_000,
  hangRate: 0.2,
  slowTailRate: 0.1,
  slowTailMaxMs: 45_000,
  noMatchRate: 0.1,
};

export interface EnginePlan {
  /** How long until the engine answers; null means it never does. */
  delayMs: number | null;
  /** What it will answer. Meaningless when delayMs is null. */
  kind: 'match' | 'no_match';
}

/** A whole number of milliseconds in [min, max). */
function between(min: number, max: number, rng: Rng): number {
  return Math.floor(min + rng() * (max - min));
}

export function plan(scenario: EngineScenario, rng: Rng, options: SimulationOptions): EnginePlan {
  switch (scenario) {
    case 'quick_match':
      return { delayMs: 2_000, kind: 'match' };
    case 'slow_match':
      return { delayMs: 30_000, kind: 'match' };
    case 'no_match':
      return { delayMs: 6_000, kind: 'no_match' };
    case 'never':
      return { delayMs: null, kind: 'match' };
    case 'realistic': {
      if (rng() < options.hangRate) return { delayMs: null, kind: 'match' };
      // The slow tail is what keeps "overdue" from meaning "dead": some requests past
      // the usual window do still answer, so waiting is a real option for the operator.
      const isSlow = rng() < options.slowTailRate;
      const delayMs = isSlow
        ? between(options.usualMaxMs, options.slowTailMaxMs, rng)
        : between(options.usualMinMs, options.usualMaxMs, rng);
      const kind = rng() < options.noMatchRate ? 'no_match' : 'match';
      return { delayMs, kind };
    }
  }
}

/** The candidate with the lowest load, ties broken at random. Undefined if there are none. */
export function pickLeastLoaded(
  candidateIds: readonly Id[],
  getActiveLoad: (contributorId: Id) => number,
  rng: Rng,
): Id | undefined {
  const loads = candidateIds.map((contributorId) => ({
    contributorId,
    load: getActiveLoad(contributorId),
  }));
  const lowest = Math.min(...loads.map((entry) => entry.load));
  const tied = loads.filter((entry) => entry.load === lowest);
  return tied[Math.floor(rng() * tied.length)]?.contributorId;
}

export class SimulatedEngine implements RoutingEngine {
  private readonly getActiveLoad: (contributorId: Id) => number;
  private readonly options: SimulationOptions;
  private readonly rng: Rng;

  /**
   * @param getActiveLoad looked up when an answer is due, not when the request arrives,
   *   so several requests in flight at once still spread across contributors.
   */
  constructor(
    getActiveLoad: (contributorId: Id) => number,
    options: Partial<SimulationOptions> & { rng?: Rng } = {},
  ) {
    const { rng, ...overrides } = options;
    this.getActiveLoad = getActiveLoad;
    this.options = { ...DEFAULT_SIMULATION, ...overrides };
    this.rng = rng ?? Math.random;
  }

  route(request: EngineRequest, onResult: (result: EngineResult) => void): void {
    const planned = plan(request.scenario, this.rng, this.options);
    if (planned.delayMs === null) return;

    const timer = setTimeout(() => {
      onResult(this.decide(planned.kind, request.candidateIds));
    }, planned.delayMs);
    // A pending answer must not keep the process alive once the server has shut down.
    timer.unref();
  }

  private decide(kind: EnginePlan['kind'], candidateIds: readonly Id[]): EngineResult {
    if (kind === 'no_match') return { kind: 'no_match' };
    const contributorId = pickLeastLoaded(candidateIds, this.getActiveLoad, this.rng);
    return contributorId === undefined ? { kind: 'no_match' } : { kind: 'match', contributorId };
  }
}
