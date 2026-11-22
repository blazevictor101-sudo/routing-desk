import { DEFAULT_ENGINE_SCENARIO, ENGINE_SCENARIOS } from '../../../shared/types';
import type { EngineScenario } from '../../../shared/types';

/**
 * Turns a string from outside the type system — localStorage, a <select> value — into
 * a scenario. Anything unrecognised falls back to the default, so a stale stored value
 * can never be sent to the server.
 */
export function scenarioFrom(raw: string | null): EngineScenario {
  return ENGINE_SCENARIOS.find((scenario) => scenario === raw) ?? DEFAULT_ENGINE_SCENARIO;
}

/** True when the next routing request will follow a script instead of the realistic engine. */
export function isScripted(scenario: EngineScenario): boolean {
  return scenario !== DEFAULT_ENGINE_SCENARIO;
}
