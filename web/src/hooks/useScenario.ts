import { useState } from 'react';
import type { EngineScenario } from '../../../shared/types';
import { scenarioFrom } from '../lib/scenario';

const STORAGE_KEY = 'routing-desk.scenario';

/**
 * Simulation only: how the engine will behave for the next routing request. Sticky
 * across reloads, because a demo is usually several requests under the same script.
 */
export function useScenario(): [EngineScenario, (scenario: EngineScenario) => void] {
  const [scenario, setScenario] = useState<EngineScenario>(() => scenarioFrom(readStored()));

  function chooseScenario(next: EngineScenario) {
    setScenario(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage can be blocked or full. The selector still works; it just is not sticky.
    }
  }

  return [scenario, chooseScenario];
}

function readStored(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    // Same as above: a browser that refuses storage starts from the default.
    return null;
  }
}
