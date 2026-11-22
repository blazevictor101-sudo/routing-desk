import type {
  AssignmentStatus,
  CandidateSnapshot,
  ExclusionReason,
  ExclusionSnapshot,
  RouteCandidates,
} from '../../shared/types';
import type { Database } from '../db/database';
import type { TaskRecord } from '../db/tasks';

/**
 * Who automatic routing may propose for a task right now, and who with the right
 * expertise is left out and why (DESIGN.md section 4, "Start routing", step 1).
 *
 * Anyone who has ever held an assignment for the task is left out for good: automation
 * does not re-propose someone already tried, otherwise a re-route would usually pick the
 * same person again. That history outranks availability as the stated reason, because
 * it is the one that will not change.
 */
export function findRouteCandidates(db: Database, task: TaskRecord): RouteCandidates {
  const assignmentsNewestFirst = db.assignments.listForTask(task.id);
  const eligible: CandidateSnapshot[] = [];
  const excluded: ExclusionSnapshot[] = [];

  for (const contributor of db.contributors.list()) {
    if (!contributor.expertise.includes(task.expertise)) continue;

    const latestAssignment = assignmentsNewestFirst.find(
      (assignment) => assignment.contributorId === contributor.id,
    );
    const identity = { contributorId: contributor.id, name: contributor.name };

    if (latestAssignment) {
      excluded.push({ ...identity, reason: reasonFromHistory(latestAssignment.status) });
    } else if (!contributor.available) {
      excluded.push({ ...identity, reason: 'unavailable' });
    } else {
      eligible.push({
        ...identity,
        activeLoad: db.assignments.countActiveForContributor(contributor.id),
      });
    }
  }

  return { eligible, excluded };
}

function reasonFromHistory(status: AssignmentStatus): ExclusionReason {
  switch (status) {
    case 'offered':
    case 'accepted':
      return 'current_assignee';
    case 'declined':
      return 'previously_declined';
    case 'failed':
      return 'previously_failed';
    case 'withdrawn':
      return 'previously_withdrawn';
    case 'completed':
      // Only a completed task has a completed assignment, and a completed task is never routed.
      throw new Error('Routing candidates were requested for a completed task.');
  }
}
