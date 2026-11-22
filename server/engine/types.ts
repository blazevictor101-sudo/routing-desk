import type { EngineScenario, Id } from '../../shared/types';

/** What the routing engine is asked: pick one of these contributors for this request. */
export interface EngineRequest {
  requestId: Id;
  /** The contributors the engine may choose from. Never empty. */
  candidateIds: Id[];
  /** Simulation only: how the simulated engine should behave for this request. */
  scenario: EngineScenario;
}

export type EngineResult = { kind: 'match'; contributorId: Id } | { kind: 'no_match' };

/**
 * A callback rather than a promise, because "answers later, or never" is the honest
 * contract: a promise that never settles looks like a bug, a callback that is never
 * called does not. It is also what lets the test engine deliver an answer synchronously.
 */
export interface RoutingEngine {
  /** Calls onResult once, later — or never. Never throws, never reports failure. */
  route(request: EngineRequest, onResult: (result: EngineResult) => void): void;
}
