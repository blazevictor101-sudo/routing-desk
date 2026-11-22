import type { DatabaseSync } from 'node:sqlite';
import {
  ATTENTION_REASONS,
  EXPERTISE_AREAS,
  PRIORITIES,
  TASK_STATUSES,
} from '../../shared/types';
import type {
  AttentionReason,
  Expertise,
  Id,
  Millis,
  Priority,
  TaskStatus,
} from '../../shared/types';
import {
  readNullableOneOf,
  readNullableString,
  readNumber,
  readOneOf,
  readString,
} from './columns';
import type { Row } from './columns';

export interface TaskRecord {
  id: Id;
  title: string;
  description: string;
  expertise: Expertise;
  priority: Priority;
  status: TaskStatus;
  attentionReason: AttentionReason | null;
  attentionDetail: string | null;
  version: number;
  createdAt: Millis;
  updatedAt: Millis;
}

export interface NewTask {
  title: string;
  description: string;
  expertise: Expertise;
  priority: Priority;
  createdAt: Millis;
}

/** Where a transition leaves a task. The attention fields are null unless it needs attention. */
export interface TaskTransition {
  status: TaskStatus;
  attentionReason: AttentionReason | null;
  attentionDetail: string | null;
  at: Millis;
}

const COLUMNS =
  'id, title, description, expertise, priority, status, attention_reason, attention_detail, ' +
  'version, created_at, updated_at';

function toTaskRecord(row: Row): TaskRecord {
  return {
    id: readNumber(row, 'id'),
    title: readString(row, 'title'),
    description: readString(row, 'description'),
    expertise: readOneOf(row, 'expertise', EXPERTISE_AREAS),
    priority: readOneOf(row, 'priority', PRIORITIES),
    status: readOneOf(row, 'status', TASK_STATUSES),
    attentionReason: readNullableOneOf(row, 'attention_reason', ATTENTION_REASONS),
    attentionDetail: readNullableString(row, 'attention_detail'),
    version: readNumber(row, 'version'),
    createdAt: readNumber(row, 'created_at'),
    updatedAt: readNumber(row, 'updated_at'),
  };
}

export type TaskStore = ReturnType<typeof createTaskStore>;

export function createTaskStore(connection: DatabaseSync) {
  // A task row has to exist before its first routing request can reference it. It goes
  // in at version 0, and the same transaction's first transition (start routing) takes
  // it to version 1 — so version 0 is never visible outside that transaction.
  const insertStatement = connection.prepare(
    `INSERT INTO tasks
       (title, description, expertise, priority, status, version, created_at, updated_at)
     VALUES
       (:title, :description, :expertise, :priority, 'routing', 0, :createdAt, :createdAt)`,
  );
  const getStatement = connection.prepare(`SELECT ${COLUMNS} FROM tasks WHERE id = ?`);
  const listStatement = connection.prepare(`SELECT ${COLUMNS} FROM tasks ORDER BY id`);
  const listByStatusStatement = connection.prepare(
    `SELECT ${COLUMNS} FROM tasks WHERE status = ? ORDER BY id`,
  );
  // The only statement that changes a task after it is inserted, so the version and
  // updated_at move on every applied transition and on nothing else.
  const applyTransitionStatement = connection.prepare(
    `UPDATE tasks
        SET status = :status,
            attention_reason = :attentionReason,
            attention_detail = :attentionDetail,
            version = version + 1,
            updated_at = :at
      WHERE id = :id`,
  );

  return {
    insert(task: NewTask): Id {
      const result = insertStatement.run({
        title: task.title,
        description: task.description,
        expertise: task.expertise,
        priority: task.priority,
        createdAt: task.createdAt,
      });
      return Number(result.lastInsertRowid);
    },

    get(id: Id): TaskRecord | undefined {
      const row = getStatement.get(id);
      return row ? toTaskRecord(row) : undefined;
    },

    list(): TaskRecord[] {
      return listStatement.all().map(toTaskRecord);
    },

    listByStatus(status: TaskStatus): TaskRecord[] {
      return listByStatusStatement.all(status).map(toTaskRecord);
    },

    applyTransition(id: Id, transition: TaskTransition): void {
      applyTransitionStatement.run({
        id,
        status: transition.status,
        attentionReason: transition.attentionReason,
        attentionDetail: transition.attentionDetail,
        at: transition.at,
      });
    },
  };
}
