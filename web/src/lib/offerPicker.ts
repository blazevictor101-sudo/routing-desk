import { EXCLUSION_REASON_LABELS } from '../../../shared/types';
import type {
  AssignCandidate,
  CurrentAssignmentSummary,
  ExclusionReason,
  LateSuggestion,
} from '../../../shared/types';

export interface CandidateGroups {
  /** Contributors whose expertise includes the task's. */
  matching: AssignCandidate[];
  /** Everyone else: offering to them is an operator override. */
  outside: AssignCandidate[];
}

/** Splits the picker's list in two, keeping the server's order within each group. */
export function groupCandidates(candidates: readonly AssignCandidate[]): CandidateGroups {
  return {
    matching: candidates.filter((candidate) => candidate.matchesExpertise),
    outside: candidates.filter((candidate) => !candidate.matchesExpertise),
  };
}

export interface CandidateFlag {
  label: string;
  /** The engine's own pick, as opposed to a caution about the contributor. */
  isSuggestion: boolean;
}

/** How an earlier assignment on this task ended, in the wording used for exclusions. */
const PRIOR_OUTCOME_REASON: Record<
  NonNullable<AssignCandidate['priorOutcome']>,
  ExclusionReason
> = {
  declined: 'previously_declined',
  failed: 'previously_failed',
  withdrawn: 'previously_withdrawn',
};

/**
 * An open offer and an accepted assignment are different things to take away, so the
 * picker says which of the two the current holder has.
 */
const HOLDER_LABELS: Record<CurrentAssignmentSummary['status'], string> = {
  offered: 'has an open offer',
  accepted: 'holds the task',
};

/**
 * Everything the operator should know about a contributor before offering them this task.
 * `holderStatus` is the status of the task's active assignment, if it has one.
 */
export function candidateFlags(
  candidate: AssignCandidate,
  lateSuggestion: LateSuggestion | null,
  holderStatus: CurrentAssignmentSummary['status'] | null = null,
): CandidateFlag[] {
  const flags: CandidateFlag[] = [];
  const caution = (reason: ExclusionReason) =>
    flags.push({ label: EXCLUSION_REASON_LABELS[reason], isSuggestion: false });

  if (candidate.isCurrentAssignee) {
    if (holderStatus) flags.push({ label: HOLDER_LABELS[holderStatus], isSuggestion: false });
    else caution('current_assignee');
  }
  if (!candidate.available) caution('unavailable');
  if (candidate.priorOutcome) caution(PRIOR_OUTCOME_REASON[candidate.priorOutcome]);
  if (lateSuggestion?.contributorId === candidate.contributorId) {
    flags.push({ label: "engine's late suggestion", isSuggestion: true });
  }
  return flags;
}
