/**
 * Formatting shared by server-written event messages and the UI, so a duration reads
 * the same in a timeline entry as it does on a live row.
 */

/** A duration as an operator reads it: `0:42`, `12:05`, `2h 4m`, `3d 1h`. */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));

  if (totalSeconds < 3600) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
  }

  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 24 * 60) {
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
  }

  const totalHours = Math.floor(totalMinutes / 60);
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return hours === 0 ? `${days}d` : `${days}d ${hours}h`;
}

/** A range of durations, e.g. the engine's usual window: `0:05–0:20`. */
export function formatWindow(minMs: number, maxMs: number): string {
  return `${formatDuration(minMs)}–${formatDuration(maxMs)}`;
}

/** How a task is referred to everywhere a human reads it: `T-12`. */
export function taskRef(id: number): string {
  return `T-${id}`;
}
