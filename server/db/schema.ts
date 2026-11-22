/**
 * The whole schema, applied on every start. Every statement is IF NOT EXISTS, so on an
 * existing database this reads the schema and writes nothing — which is what lets a
 * second server started by mistake fail on the port without having touched the file.
 *
 * Timestamps are INTEGER epoch milliseconds supplied by the injected clock, never
 * CURRENT_TIMESTAMP: the seed backdates history and tests control time.
 */
import {
  ASSIGNMENT_STATUSES,
  ATTENTION_REASONS,
  ENGINE_SCENARIOS,
  EVENT_TYPES,
  EXPERTISE_AREAS,
  PRIORITIES,
  REQUEST_STATUSES,
  TASK_STATUSES,
} from '../../shared/types';
import {
  ACTORS,
  ASSIGNMENT_SOURCES,
  REQUEST_CLOSED_REASONS,
  REQUEST_OUTCOMES,
  REQUEST_TRIGGERS,
} from './vocabulary';

/**
 * Renders a vocabulary as the body of an SQL IN (...) list. The values are compile-time
 * constants from the contract, never user input, so the CHECK constraints cannot drift
 * from the types the rest of the code is written against.
 */
function sqlList(values: readonly string[]): string {
  return values.map((value) => `'${value}'`).join(', ');
}

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS contributors (
  id        INTEGER PRIMARY KEY,
  name      TEXT    NOT NULL,
  expertise TEXT    NOT NULL,
  available INTEGER NOT NULL CHECK (available IN (0, 1))
);

-- One row per database-wide value. 'roster_version' counts contributor changes, so a
-- roster upload can be made conditional on the roster its preview was computed against.
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT    PRIMARY KEY,
  value INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id               INTEGER PRIMARY KEY,
  title            TEXT    NOT NULL,
  description      TEXT    NOT NULL,
  expertise        TEXT    NOT NULL CHECK (expertise IN (${sqlList(EXPERTISE_AREAS)})),
  priority         TEXT    NOT NULL CHECK (priority IN (${sqlList(PRIORITIES)})),
  status           TEXT    NOT NULL CHECK (status IN (${sqlList(TASK_STATUSES)})),
  attention_reason TEXT    CHECK (attention_reason IN (${sqlList(ATTENTION_REASONS)})),
  attention_detail TEXT,
  version          INTEGER NOT NULL,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  -- R7: a task has an attention reason exactly when it needs attention.
  CHECK ((status = 'needs_attention') = (attention_reason IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS routing_requests (
  id                      INTEGER PRIMARY KEY,
  task_id                 INTEGER NOT NULL REFERENCES tasks (id),
  attempt                 INTEGER NOT NULL,
  status                  TEXT    NOT NULL CHECK (status IN (${sqlList(REQUEST_STATUSES)})),
  "trigger"               TEXT    NOT NULL CHECK ("trigger" IN (${sqlList(REQUEST_TRIGGERS)})),
  scenario                TEXT    NOT NULL CHECK (scenario IN (${sqlList(ENGINE_SCENARIOS)})),
  candidates              TEXT    NOT NULL,
  excluded                TEXT    NOT NULL,
  started_at              INTEGER NOT NULL,
  returned_at             INTEGER,
  outcome                 TEXT    CHECK (outcome IN (${sqlList(REQUEST_OUTCOMES)})),
  selected_contributor_id INTEGER REFERENCES contributors (id),
  closed_at               INTEGER,
  closed_reason           TEXT    CHECK (closed_reason IN (${sqlList(REQUEST_CLOSED_REASONS)})),
  UNIQUE (task_id, attempt)
);

-- R7: the task's current request IS its pending row, so there can be only one.
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_request_per_task
  ON routing_requests (task_id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS assignments (
  id             INTEGER PRIMARY KEY,
  task_id        INTEGER NOT NULL REFERENCES tasks (id),
  contributor_id INTEGER NOT NULL REFERENCES contributors (id),
  source         TEXT    NOT NULL CHECK (source IN (${sqlList(ASSIGNMENT_SOURCES)})),
  request_id     INTEGER REFERENCES routing_requests (id),
  status         TEXT    NOT NULL CHECK (status IN (${sqlList(ASSIGNMENT_STATUSES)})),
  reason         TEXT,
  -- Whether the contributor lacked the task's expertise WHEN THE OFFER WAS MADE. Stored,
  -- because a contributor's expertise can be edited afterwards and history must not move.
  expertise_override INTEGER NOT NULL CHECK (expertise_override IN (0, 1)),
  created_at     INTEGER NOT NULL,
  responded_at   INTEGER,
  ended_at       INTEGER
);

-- R7: the task's current assignment IS its offered-or-accepted row, so there can be only one.
CREATE UNIQUE INDEX IF NOT EXISTS one_active_assignment_per_task
  ON assignments (task_id) WHERE status IN ('offered', 'accepted');

CREATE INDEX IF NOT EXISTS assignments_by_task ON assignments (task_id);
CREATE INDEX IF NOT EXISTS assignments_by_contributor ON assignments (contributor_id);

CREATE TABLE IF NOT EXISTS task_events (
  id            INTEGER PRIMARY KEY,
  task_id       INTEGER REFERENCES tasks (id),
  at            INTEGER NOT NULL,
  actor         TEXT    NOT NULL CHECK (actor IN (${sqlList(ACTORS)})),
  type          TEXT    NOT NULL CHECK (type IN (${sqlList(EVENT_TYPES)})),
  message       TEXT    NOT NULL,
  data          TEXT,
  request_id    INTEGER REFERENCES routing_requests (id),
  assignment_id INTEGER REFERENCES assignments (id)
);

CREATE INDEX IF NOT EXISTS task_events_by_task ON task_events (task_id, at, id);
CREATE INDEX IF NOT EXISTS task_events_by_time ON task_events (at, id);
`;
