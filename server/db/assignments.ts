import type { DatabaseSync } from 'node:sqlite';
import { ASSIGNMENT_STATUSES } from '../../shared/types';
import type { AssignmentSource, AssignmentStatus, Id, Millis } from '../../shared/types';
import {
  readBoolean,
  readNullableNumber,
  readNullableString,
  readNumber,
  readOneOf,
  readString,
} from './columns';
import type { Row } from './columns';
import { ACTIVE_STATUSES, ASSIGNMENT_SOURCES } from './vocabulary';
import type { ActiveAssignmentStatus } from './vocabulary';

export interface AssignmentRecord {
  id: Id;
  taskId: Id;
  contributorId: Id;
  source: AssignmentSource;
  /** The routing request that produced this assignment, when the engine made it. */
  requestId: Id | null;
  status: AssignmentStatus;
  /** Decline or failure reason. */
  reason: string | null;
  /** True when the contributor did not have the task's expertise at the time of the offer. */
  expertiseOverride: boolean;
  createdAt: Millis;
  /** When the contributor accepted or declined. */
  respondedAt: Millis | null;
  /** When the assignment stopped being active. */
  endedAt: Millis | null;
}

/** The assignment that currently holds a task. */
export interface ActiveAssignmentRecord extends AssignmentRecord {
  status: ActiveAssignmentStatus;
}

export interface NewOffer {
  taskId: Id;
  contributorId: Id;
  source: AssignmentSource;
  requestId: Id | null;
  expertiseOverride: boolean;
  createdAt: Millis;
}

/** One task a contributor currently holds, for the contributor list. */
export interface HeldTask {
  taskId: Id;
  title: string;
  assignmentStatus: ActiveAssignmentStatus;
}

const COLUMNS =
  'id, task_id, contributor_id, source, request_id, status, reason, expertise_override, ' +
  'created_at, responded_at, ended_at';

function toAssignmentRecord(row: Row): AssignmentRecord {
  return {
    id: readNumber(row, 'id'),
    taskId: readNumber(row, 'task_id'),
    contributorId: readNumber(row, 'contributor_id'),
    source: readOneOf(row, 'source', ASSIGNMENT_SOURCES),
    requestId: readNullableNumber(row, 'request_id'),
    status: readOneOf(row, 'status', ASSIGNMENT_STATUSES),
    reason: readNullableString(row, 'reason'),
    expertiseOverride: readBoolean(row, 'expertise_override'),
    createdAt: readNumber(row, 'created_at'),
    respondedAt: readNullableNumber(row, 'responded_at'),
    endedAt: readNullableNumber(row, 'ended_at'),
  };
}

function toActiveAssignmentRecord(row: Row): ActiveAssignmentRecord {
  return { ...toAssignmentRecord(row), status: readOneOf(row, 'status', ACTIVE_STATUSES) };
}

function toHeldTask(row: Row): HeldTask {
  return {
    taskId: readNumber(row, 'task_id'),
    title: readString(row, 'title'),
    assignmentStatus: readOneOf(row, 'status', ACTIVE_STATUSES),
  };
}

export type AssignmentStore = ReturnType<typeof createAssignmentStore>;

export function createAssignmentStore(connection: DatabaseSync) {
  const insertOfferedStatement = connection.prepare(
    `INSERT INTO assignments
       (task_id, contributor_id, source, request_id, status, expertise_override, created_at)
     VALUES (:taskId, :contributorId, :source, :requestId, 'offered', :expertiseOverride, :createdAt)`,
  );
  const getStatement = connection.prepare(`SELECT ${COLUMNS} FROM assignments WHERE id = ?`);
  const getActiveStatement = connection.prepare(
    `SELECT ${COLUMNS} FROM assignments WHERE task_id = ? AND status IN ('offered', 'accepted')`,
  );
  const listForTaskStatement = connection.prepare(
    `SELECT ${COLUMNS} FROM assignments WHERE task_id = ? ORDER BY id DESC`,
  );
  const markAcceptedStatement = connection.prepare(
    `UPDATE assignments SET status = 'accepted', responded_at = :at WHERE id = :id`,
  );
  const markDeclinedStatement = connection.prepare(
    `UPDATE assignments
        SET status = 'declined', reason = :reason, responded_at = :at, ended_at = :at
      WHERE id = :id`,
  );
  // Failed, withdrawn and completed are not responses from the contributor, so they
  // leave responded_at as it was.
  const endStatement = connection.prepare(
    'UPDATE assignments SET status = :status, reason = :reason, ended_at = :at WHERE id = :id',
  );
  const countActiveForContributorStatement = connection.prepare(
    `SELECT COUNT(*) AS total FROM assignments
      WHERE contributor_id = ? AND status IN ('offered', 'accepted')`,
  );
  const listHeldTasksStatement = connection.prepare(
    `SELECT a.task_id, a.status, t.title
       FROM assignments a JOIN tasks t ON t.id = a.task_id
      WHERE a.contributor_id = ? AND a.status IN ('offered', 'accepted')
      ORDER BY a.id`,
  );

  return {
    insertOffered(offer: NewOffer): Id {
      const result = insertOfferedStatement.run({
        taskId: offer.taskId,
        contributorId: offer.contributorId,
        source: offer.source,
        requestId: offer.requestId,
        expertiseOverride: offer.expertiseOverride ? 1 : 0,
        createdAt: offer.createdAt,
      });
      return Number(result.lastInsertRowid);
    },

    get(id: Id): AssignmentRecord | undefined {
      const row = getStatement.get(id);
      return row ? toAssignmentRecord(row) : undefined;
    },

    /** The task's one offered-or-accepted assignment, if it has one. */
    getActive(taskId: Id): ActiveAssignmentRecord | undefined {
      const row = getActiveStatement.get(taskId);
      return row ? toActiveAssignmentRecord(row) : undefined;
    },

    /** Newest first. */
    listForTask(taskId: Id): AssignmentRecord[] {
      return listForTaskStatement.all(taskId).map(toAssignmentRecord);
    },

    markAccepted(id: Id, at: Millis): void {
      markAcceptedStatement.run({ id, at });
    },

    markDeclined(id: Id, reason: string | null, at: Millis): void {
      markDeclinedStatement.run({ id, reason, at });
    },

    end(
      id: Id,
      status: Extract<AssignmentStatus, 'failed' | 'withdrawn' | 'completed'>,
      reason: string | null,
      at: Millis,
    ): void {
      endStatement.run({ id, status, reason, at });
    },

    /** A contributor's active load: how many offered or accepted assignments they hold. */
    countActiveForContributor(contributorId: Id): number {
      const row = countActiveForContributorStatement.get(contributorId);
      return row ? readNumber(row, 'total') : 0;
    },

    listHeldTasks(contributorId: Id): HeldTask[] {
      return listHeldTasksStatement.all(contributorId).map(toHeldTask);
    },
  };
}
