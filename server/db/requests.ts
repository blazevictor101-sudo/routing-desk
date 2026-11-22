import type { DatabaseSync } from 'node:sqlite';
import { ENGINE_SCENARIOS, REQUEST_STATUSES } from '../../shared/types';
import type {
  CandidateSnapshot,
  EngineScenario,
  ExclusionSnapshot,
  Id,
  Millis,
  RequestClosedReason,
  RequestOutcome,
  RequestStatus,
  RequestTrigger,
} from '../../shared/types';
import {
  readJson,
  readNullableNumber,
  readNullableOneOf,
  readNumber,
  readOneOf,
} from './columns';
import type { Row } from './columns';
import { candidateSnapshotsSchema, exclusionSnapshotsSchema } from './jsonColumns';
import { REQUEST_CLOSED_REASONS, REQUEST_OUTCOMES, REQUEST_TRIGGERS } from './vocabulary';

export interface RequestRecord {
  id: Id;
  taskId: Id;
  /** 1-based, per task. */
  attempt: number;
  status: RequestStatus;
  trigger: RequestTrigger;
  scenario: EngineScenario;
  candidates: CandidateSnapshot[];
  excluded: ExclusionSnapshot[];
  startedAt: Millis;
  returnedAt: Millis | null;
  outcome: RequestOutcome | null;
  selectedContributorId: Id | null;
  closedAt: Millis | null;
  closedReason: RequestClosedReason | null;
}

export interface NewPendingRequest {
  taskId: Id;
  attempt: number;
  trigger: RequestTrigger;
  scenario: EngineScenario;
  candidates: CandidateSnapshot[];
  excluded: ExclusionSnapshot[];
  startedAt: Millis;
}

/** What the engine said, as recorded on the request. */
export interface RequestAnswer {
  returnedAt: Millis;
  outcome: RequestOutcome;
  selectedContributorId: Id | null;
}

/** How a pending request stops being live. */
export interface RequestClosure {
  status: Exclude<RequestStatus, 'pending'>;
  closedAt: Millis;
  closedReason: RequestClosedReason | null;
  /** Null when the request is closed without having answered (superseded or lost). */
  answer: RequestAnswer | null;
}

const COLUMNS =
  'id, task_id, attempt, status, "trigger", scenario, candidates, excluded, started_at, ' +
  'returned_at, outcome, selected_contributor_id, closed_at, closed_reason';

function toRequestRecord(row: Row): RequestRecord {
  return {
    id: readNumber(row, 'id'),
    taskId: readNumber(row, 'task_id'),
    attempt: readNumber(row, 'attempt'),
    status: readOneOf(row, 'status', REQUEST_STATUSES),
    trigger: readOneOf(row, 'trigger', REQUEST_TRIGGERS),
    scenario: readOneOf(row, 'scenario', ENGINE_SCENARIOS),
    candidates: readJson(row, 'candidates', candidateSnapshotsSchema),
    excluded: readJson(row, 'excluded', exclusionSnapshotsSchema),
    startedAt: readNumber(row, 'started_at'),
    returnedAt: readNullableNumber(row, 'returned_at'),
    outcome: readNullableOneOf(row, 'outcome', REQUEST_OUTCOMES),
    selectedContributorId: readNullableNumber(row, 'selected_contributor_id'),
    closedAt: readNullableNumber(row, 'closed_at'),
    closedReason: readNullableOneOf(row, 'closed_reason', REQUEST_CLOSED_REASONS),
  };
}

export type RequestStore = ReturnType<typeof createRequestStore>;

export function createRequestStore(connection: DatabaseSync) {
  const insertPendingStatement = connection.prepare(
    `INSERT INTO routing_requests
       (task_id, attempt, status, "trigger", scenario, candidates, excluded, started_at)
     VALUES
       (:taskId, :attempt, 'pending', :trigger, :scenario, :candidates, :excluded, :startedAt)`,
  );
  const getStatement = connection.prepare(`SELECT ${COLUMNS} FROM routing_requests WHERE id = ?`);
  const getPendingStatement = connection.prepare(
    `SELECT ${COLUMNS} FROM routing_requests WHERE task_id = ? AND status = 'pending'`,
  );
  const listForTaskStatement = connection.prepare(
    `SELECT ${COLUMNS} FROM routing_requests WHERE task_id = ? ORDER BY attempt DESC`,
  );
  const countForTaskStatement = connection.prepare(
    'SELECT COUNT(*) AS total FROM routing_requests WHERE task_id = ?',
  );
  // R1, fencing. The WHERE clause is the whole mechanism: only a request that is still
  // pending can be closed, and the caller learns which case it was from the row count.
  const closeIfPendingStatement = connection.prepare(
    `UPDATE routing_requests
        SET status = :status,
            closed_at = :closedAt,
            closed_reason = :closedReason,
            returned_at = :returnedAt,
            outcome = :outcome,
            selected_contributor_id = :selectedContributorId
      WHERE id = :id AND status = 'pending'`,
  );
  // A late answer is written down once and never overwrites what is already recorded.
  const recordLateAnswerStatement = connection.prepare(
    `UPDATE routing_requests
        SET returned_at = :returnedAt,
            outcome = :outcome,
            selected_contributor_id = :selectedContributorId
      WHERE id = :id AND returned_at IS NULL`,
  );

  return {
    insertPending(request: NewPendingRequest): Id {
      const result = insertPendingStatement.run({
        taskId: request.taskId,
        attempt: request.attempt,
        trigger: request.trigger,
        scenario: request.scenario,
        candidates: JSON.stringify(request.candidates),
        excluded: JSON.stringify(request.excluded),
        startedAt: request.startedAt,
      });
      return Number(result.lastInsertRowid);
    },

    get(id: Id): RequestRecord | undefined {
      const row = getStatement.get(id);
      return row ? toRequestRecord(row) : undefined;
    },

    /** The task's one live request, if it has one. */
    getPending(taskId: Id): RequestRecord | undefined {
      const row = getPendingStatement.get(taskId);
      return row ? toRequestRecord(row) : undefined;
    },

    /** Newest attempt first. */
    listForTask(taskId: Id): RequestRecord[] {
      return listForTaskStatement.all(taskId).map(toRequestRecord);
    },

    /** Attempts are numbered 1..n without gaps, so this is also the latest attempt number. */
    countForTask(taskId: Id): number {
      const row = countForTaskStatement.get(taskId);
      return row ? readNumber(row, 'total') : 0;
    },

    /** Returns true when the request was still live and is now closed; false when it was not. */
    closeIfPending(id: Id, closure: RequestClosure): boolean {
      const result = closeIfPendingStatement.run({
        id,
        status: closure.status,
        closedAt: closure.closedAt,
        closedReason: closure.closedReason,
        returnedAt: closure.answer ? closure.answer.returnedAt : null,
        outcome: closure.answer ? closure.answer.outcome : null,
        selectedContributorId: closure.answer ? closure.answer.selectedContributorId : null,
      });
      return Number(result.changes) === 1;
    },

    recordLateAnswer(id: Id, answer: RequestAnswer): void {
      recordLateAnswerStatement.run({
        id,
        returnedAt: answer.returnedAt,
        outcome: answer.outcome,
        selectedContributorId: answer.selectedContributorId,
      });
    },
  };
}
