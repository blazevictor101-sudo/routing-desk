import { EXCLUSION_REASON_LABELS } from '../../../shared/types';
import type {
  Actor,
  ExclusionSnapshot,
  RoutingRequestView,
  TaskEventView,
} from '../../../shared/types';

export const ACTOR_LABELS: Record<Actor, string> = {
  operator: 'Operator',
  engine: 'Engine',
  contributor: 'Contributor',
  system: 'System',
};

/**
 * The routing request a "routing started" entry is about, so the entry can show who
 * that request was sent to and who was left out. Null for every other entry.
 */
export function requestBehind(
  event: TaskEventView,
  requests: readonly RoutingRequestView[],
): RoutingRequestView | null {
  if (event.type !== 'routing.started' || event.requestId === null) return null;
  return requests.find((request) => request.id === event.requestId) ?? null;
}

/**
 * Who was left out when routing was skipped because nobody was eligible. No request
 * exists in that case, so the list travels in the event's own data.
 * Null for every other entry.
 */
export function excludedWhenSkipped(event: TaskEventView): ExclusionSnapshot[] | null {
  if (event.type !== 'routing.skipped_no_candidates') return null;
  // Event data is untyped JSON on the wire, so it is checked rather than assumed.
  const excluded: unknown = event.data?.excluded;
  return Array.isArray(excluded) ? excluded.filter(isExclusionSnapshot) : [];
}

/** A late result changed nothing; the timeline marks it apart from results that were applied. */
export function isLateResult(event: TaskEventView): boolean {
  return event.type === 'routing.late_result';
}

function isExclusionSnapshot(value: unknown): value is ExclusionSnapshot {
  if (typeof value !== 'object' || value === null) return false;
  if (!('contributorId' in value) || !('name' in value) || !('reason' in value)) return false;
  return (
    typeof value.contributorId === 'number' &&
    typeof value.name === 'string' &&
    typeof value.reason === 'string' &&
    Object.hasOwn(EXCLUSION_REASON_LABELS, value.reason)
  );
}
