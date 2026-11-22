import type { Id } from '../../../shared/types';

/**
 * The open task lives in the URL hash (`#task=12`) so a refresh, or a pasted link,
 * reopens the same drawer.
 */
const TASK_HASH = /^#task=(\d+)$/;

/** The task id in a location hash, or null when the hash does not name a task. */
export function parseTaskHash(hash: string): Id | null {
  const digits = TASK_HASH.exec(hash)?.[1];
  if (digits === undefined) return null;
  const taskId = Number(digits);
  // A run of digits too long to be an id would otherwise turn into a rounded number.
  return Number.isSafeInteger(taskId) ? taskId : null;
}

export function formatTaskHash(taskId: Id): string {
  return `#task=${taskId}`;
}
