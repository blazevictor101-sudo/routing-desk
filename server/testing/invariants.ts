import { expect } from 'vitest';
import { taskRef } from '../../shared/format';
import type { AssignmentStatus } from '../../shared/types';
import type { Database } from '../db/database';

/**
 * What must be true of every task after every transition (R7). Run at the end of every
 * domain test, whatever the test was about.
 *
 * - a task has a pending request exactly when it is routing, and never more than one;
 * - a task has an active assignment exactly when it is offered (an offered one) or
 *   assigned (an accepted one), and never more than one;
 * - a task has an attention reason exactly when it needs attention.
 */
export function assertInvariants(db: Database): void {
  for (const task of db.tasks.list()) {
    const label = `${taskRef(task.id)} (${task.status})`;

    const pendingRequests = db.requests
      .listForTask(task.id)
      .filter((request) => request.status === 'pending');
    expect(pendingRequests.length, `${label}: pending requests`).toBe(
      task.status === 'routing' ? 1 : 0,
    );

    const activeStatuses = db.assignments
      .listForTask(task.id)
      .map((assignment) => assignment.status)
      .filter((status) => status === 'offered' || status === 'accepted');
    const expectedActive: AssignmentStatus[] =
      task.status === 'offered' ? ['offered'] : task.status === 'assigned' ? ['accepted'] : [];
    expect(activeStatuses, `${label}: active assignments`).toEqual(expectedActive);

    expect(task.attentionReason !== null, `${label}: has an attention reason`).toBe(
      task.status === 'needs_attention',
    );
  }
}
