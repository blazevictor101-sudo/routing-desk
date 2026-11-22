import type { CurrentAssignmentSummary, RespondToAssignmentBody } from '../../../shared/types';

/** The simulated responses that carry a reason. */
export type ReasonedResponse = Extract<RespondToAssignmentBody['response'], 'decline' | 'fail'>;

/**
 * A plausible reason to pre-fill, so the simulated timeline reads like a real one
 * without the person driving the demo having to invent text.
 */
export function defaultReason(
  response: ReasonedResponse,
  assignmentStatus: CurrentAssignmentSummary['status'],
): string {
  if (response === 'decline') return 'At capacity this week';
  // A failure before acceptance is a delivery problem; after it, the contributor's.
  return assignmentStatus === 'offered' ? 'Offer could not be delivered' : 'Dropped out before starting';
}
