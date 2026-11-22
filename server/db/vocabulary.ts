/**
 * Runtime lists for vocabularies that shared/types.ts declares only as types.
 *
 * The schema's CHECK constraints and the row mappers both need the values at runtime:
 * one to refuse anything else on the way in, the other to narrow a TEXT column back to
 * its union on the way out. `satisfies` makes a typo here a compile error.
 */
import type {
  Actor,
  AssignmentSource,
  AssignmentStatus,
  ExclusionReason,
  RequestClosedReason,
  RequestOutcome,
  RequestTrigger,
} from '../../shared/types';

export const REQUEST_TRIGGERS = [
  'submit',
  'reroute',
  'restart_reissue',
] as const satisfies readonly RequestTrigger[];

export const REQUEST_OUTCOMES = ['match', 'no_match'] as const satisfies readonly RequestOutcome[];

export const REQUEST_CLOSED_REASONS = [
  'manual_assignment',
  'rerouted',
  'cancelled',
  'server_restart',
] as const satisfies readonly RequestClosedReason[];

export const ASSIGNMENT_SOURCES = [
  'engine',
  'operator',
] as const satisfies readonly AssignmentSource[];

export const ACTORS = [
  'operator',
  'engine',
  'contributor',
  'system',
] as const satisfies readonly Actor[];

export const EXCLUSION_REASONS = [
  'unavailable',
  'previously_declined',
  'previously_failed',
  'previously_withdrawn',
  'current_assignee',
] as const satisfies readonly ExclusionReason[];

/** The statuses of an assignment that still holds its task. */
export const ACTIVE_STATUSES = [
  'offered',
  'accepted',
] as const satisfies readonly AssignmentStatus[];
export type ActiveAssignmentStatus = (typeof ACTIVE_STATUSES)[number];
