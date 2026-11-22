/**
 * Where a task sits in the operator's queue, and why.
 *
 * This is the product's definition of "needs attention". It is derived from timestamps
 * on every tick rather than stored, because the things it flags — an overdue request,
 * an unanswered offer — are not state changes: the request is still pending, the offer
 * is still open. Silence is surfaced, never interpreted.
 *
 * The queue sections and the header counters both go through this one function, so they
 * cannot disagree.
 */
import type { AppConfig, Millis, Priority, TaskSummary } from './types';

export type QueueSection = 'attention' | 'in_flight' | 'assigned' | 'closed';

export type AttentionFlag =
  /** Status is `needs_attention`: automation stopped and is waiting for a decision. */
  | 'needs_decision'
  /** A routing request has been pending longer than the engine's usual window. */
  | 'routing_overdue'
  /** An offer has gone unanswered longer than `offerQuietAfterMs`. */
  | 'offer_unanswered'
  /** An offer is open with a contributor who has since been marked unavailable. */
  | 'offeree_unavailable';

export interface TaskClassification {
  section: QueueSection;
  /** Why the task is in the attention section; null in every other section. */
  flag: AttentionFlag | null;
  /**
   * How long the thing the task is waiting on has been outstanding: the pending
   * request, or the open offer. Null when the task is not waiting on anyone.
   */
  waitingMs: number | null;
}

export function classifyTask(
  task: TaskSummary,
  now: Millis,
  config: AppConfig,
): TaskClassification {
  switch (task.status) {
    case 'completed':
    case 'cancelled':
      return { section: 'closed', flag: null, waitingMs: null };

    case 'needs_attention':
      return { section: 'attention', flag: 'needs_decision', waitingMs: null };

    case 'assigned':
      return { section: 'assigned', flag: null, waitingMs: null };

    case 'routing': {
      const request = task.currentRequest;
      // A routing task always has a pending request; if the data ever says otherwise,
      // put it in front of the operator rather than hide it.
      if (!request) return { section: 'attention', flag: 'routing_overdue', waitingMs: null };
      const waitingMs = Math.max(0, now - request.startedAt);
      return waitingMs > config.overdueAfterMs
        ? { section: 'attention', flag: 'routing_overdue', waitingMs }
        : { section: 'in_flight', flag: null, waitingMs };
    }

    case 'offered': {
      const assignment = task.currentAssignment;
      if (!assignment) return { section: 'attention', flag: 'offer_unanswered', waitingMs: null };
      const waitingMs = Math.max(0, now - assignment.createdAt);
      if (!assignment.contributorAvailable) {
        return { section: 'attention', flag: 'offeree_unavailable', waitingMs };
      }
      return waitingMs > config.offerQuietAfterMs
        ? { section: 'attention', flag: 'offer_unanswered', waitingMs }
        : { section: 'in_flight', flag: null, waitingMs };
    }
  }
}

const PRIORITY_RANK: Record<Priority, number> = { high: 0, normal: 1, low: 2 };

/**
 * Open work: highest priority first, then the oldest task. Ordering by task age — the
 * age shown on the row — rather than by time in the current state means a task does not
 * sink down the list every time it is retried.
 */
export function compareOpenTasks(a: TaskSummary, b: TaskSummary): number {
  return (
    PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
    a.createdAt - b.createdAt ||
    a.id - b.id
  );
}

/** Closed work: most recently closed first. */
export function compareClosedTasks(a: TaskSummary, b: TaskSummary): number {
  return b.updatedAt - a.updatedAt || b.id - a.id;
}

export interface ClassifiedTask {
  task: TaskSummary;
  classification: TaskClassification;
}

export type Queue = Record<QueueSection, ClassifiedTask[]>;

/** Classifies and orders every task into the four queue sections. */
export function buildQueue(tasks: readonly TaskSummary[], now: Millis, config: AppConfig): Queue {
  const queue: Queue = { attention: [], in_flight: [], assigned: [], closed: [] };

  for (const task of tasks) {
    const classification = classifyTask(task, now, config);
    queue[classification.section].push({ task, classification });
  }

  queue.attention.sort((a, b) => compareOpenTasks(a.task, b.task));
  queue.in_flight.sort((a, b) => compareOpenTasks(a.task, b.task));
  queue.assigned.sort((a, b) => compareOpenTasks(a.task, b.task));
  queue.closed.sort((a, b) => compareClosedTasks(a.task, b.task));

  return queue;
}
