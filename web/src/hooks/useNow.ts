import { useEffect, useState } from 'react';
import type { Millis } from '../../../shared/types';

const TICK_MS = 1000;

/**
 * The server's clock, advancing once a second.
 *
 * Call it once, at the top of the app, and pass the value down: every timer on screen
 * is then derived from the same instant and from server timestamps, so two rows can
 * never disagree and "0:14" survives a reload.
 *
 * @param clockOffsetMs server clock minus browser clock, measured when the last
 *   snapshot arrived.
 */
export function useNow(clockOffsetMs: number): Millis {
  const [browserNow, setBrowserNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setBrowserNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, []);

  return browserNow + clockOffsetMs;
}
