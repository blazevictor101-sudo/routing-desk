import type { TaskClassification } from '../../../shared/queue';
import type { TaskSummary } from '../../../shared/types';

/**
 * The single button a Needs-attention row carries.
 * - retry: one click, sends a new routing request.
 * - offer: opens the task with the offer picker.
 * - review: opens the task; the choice between its options needs the drawer's context.
 */
export type RowAction =
  | { kind: 'retry'; label: 'Retry routing' }
  | { kind: 'offer'; label: 'Offer to…' }
  | { kind: 'review'; label: 'Review' };

/** Null for every row outside the attention section: those rows only open the task. */
export function rowActionFor(
  task: TaskSummary,
  classification: TaskClassification,
): RowAction | null {
  switch (classification.flag) {
    case null:
      return null;

    case 'routing_overdue':
      return { kind: 'retry', label: 'Retry routing' };

    // Withdrawing an offer takes the task away from a person, so it is never a row click.
    case 'offer_unanswered':
    case 'offeree_unavailable':
      return { kind: 'review', label: 'Review' };

    case 'needs_decision':
      // A row has no candidate list. "No candidates" is the one reason that already
      // says a retry has nobody to go to, so the useful next step is a manual offer.
      return task.attentionReason === 'no_candidates'
        ? { kind: 'offer', label: 'Offer to…' }
        : { kind: 'retry', label: 'Retry routing' };
  }
}
