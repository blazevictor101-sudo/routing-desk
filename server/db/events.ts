import type { DatabaseSync } from 'node:sqlite';
import { EVENT_TYPES } from '../../shared/types';
import type { Actor, EventType, Id, Millis, TaskEventView } from '../../shared/types';
import {
  readNullableJson,
  readNullableNumber,
  readNullableString,
  readNumber,
  readOneOf,
  readString,
} from './columns';
import type { Row } from './columns';
import { eventDataSchema } from './jsonColumns';
import { ACTORS } from './vocabulary';

export interface NewEvent {
  /** Null for events that are not about a task (contributor availability). */
  taskId: Id | null;
  at: Millis;
  actor: Actor;
  type: EventType;
  /** A complete sentence; the timeline renders it as-is. */
  message: string;
  data: Record<string, unknown> | null;
  requestId: Id | null;
  assignmentId: Id | null;
}

// Every read joins the task title, because the activity feed shows events from many
// tasks side by side and needs to say which task each one is about.
const SELECT_WITH_TITLE = `
  SELECT e.id, e.task_id, t.title AS task_title, e.at, e.actor, e.type, e.message, e.data,
         e.request_id, e.assignment_id
    FROM task_events e LEFT JOIN tasks t ON t.id = e.task_id`;

function toEventView(row: Row): TaskEventView {
  return {
    id: readNumber(row, 'id'),
    taskId: readNullableNumber(row, 'task_id'),
    taskTitle: readNullableString(row, 'task_title'),
    at: readNumber(row, 'at'),
    actor: readOneOf(row, 'actor', ACTORS),
    type: readOneOf(row, 'type', EVENT_TYPES),
    message: readString(row, 'message'),
    data: readNullableJson(row, 'data', eventDataSchema),
    requestId: readNullableNumber(row, 'request_id'),
    assignmentId: readNullableNumber(row, 'assignment_id'),
  };
}

export type EventStore = ReturnType<typeof createEventStore>;

/** R6: append-only. There is an insert and two reads; nothing updates or deletes an event. */
export function createEventStore(connection: DatabaseSync) {
  const insertStatement = connection.prepare(
    `INSERT INTO task_events (task_id, at, actor, type, message, data, request_id, assignment_id)
     VALUES (:taskId, :at, :actor, :type, :message, :data, :requestId, :assignmentId)`,
  );
  const listForTaskStatement = connection.prepare(
    `${SELECT_WITH_TITLE} WHERE e.task_id = ? ORDER BY e.at ASC, e.id ASC`,
  );
  const listRecentStatement = connection.prepare(
    `${SELECT_WITH_TITLE} ORDER BY e.at DESC, e.id DESC LIMIT ?`,
  );

  return {
    insert(event: NewEvent): Id {
      const result = insertStatement.run({
        taskId: event.taskId,
        at: event.at,
        actor: event.actor,
        type: event.type,
        message: event.message,
        data: event.data === null ? null : JSON.stringify(event.data),
        requestId: event.requestId,
        assignmentId: event.assignmentId,
      });
      return Number(result.lastInsertRowid);
    },

    /** One task's timeline, oldest first. */
    listForTask(taskId: Id): TaskEventView[] {
      return listForTaskStatement.all(taskId).map(toEventView);
    },

    /** The activity feed across all tasks, newest first. */
    listRecent(limit: number): TaskEventView[] {
      return listRecentStatement.all(limit).map(toEventView);
    },
  };
}
