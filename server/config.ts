import type { AppConfig } from '../shared/types';
import { DEFAULT_SIMULATION } from './engine/simulated';

/**
 * What the server tells the UI about timing. The engine figures are read from the
 * simulator's own defaults so the copy on screen ("usual 0:05–0:20") cannot drift from
 * how the engine actually behaves.
 */
export const APP_CONFIG: AppConfig = {
  // "Overdue" starts where the engine's usual window ends.
  overdueAfterMs: DEFAULT_SIMULATION.usualMaxMs,
  offerQuietAfterMs: 120_000,
  engine: {
    usualMinMs: DEFAULT_SIMULATION.usualMinMs,
    usualMaxMs: DEFAULT_SIMULATION.usualMaxMs,
    hangRate: DEFAULT_SIMULATION.hangRate,
  },
};
