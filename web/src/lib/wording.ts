import { formatWindow } from '../../../shared/format';
import type { AppConfig, TaskSummary } from '../../../shared/types';

/** "1 candidate", "3 candidates". */
export function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** A rate the way an operator would say it: 0.2 becomes "about 1 in 5". */
export function oddsOf(rate: number): string {
  return `about 1 in ${Math.round(1 / rate)}`;
}

/** The engine's usual response window, e.g. "0:05–0:20". */
export function usualWindow(config: AppConfig): string {
  return formatWindow(config.engine.usualMinMs, config.engine.usualMaxMs);
}

/**
 * Who holds the task's active assignment. The contract says an offered or assigned task
 * always has one; the fallback keeps a sentence readable if the data ever disagrees.
 */
export function holderName(task: TaskSummary): string {
  return task.currentAssignment?.contributorName ?? 'the current assignee';
}

/** A sentence fragment that can be followed by a full stop without doubling it. */
export function withoutFinalStop(text: string): string {
  return text.replace(/\.$/, '');
}
