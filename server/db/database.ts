/**
 * The one database object the rest of the server is given: a store per table plus the
 * transaction helper, all on a single connection (R4 — one process, one writer).
 */
import { DatabaseSync } from 'node:sqlite';
import { createAssignmentStore } from './assignments';
import type { AssignmentStore } from './assignments';
import { createContributorStore } from './contributors';
import type { ContributorStore } from './contributors';
import { createEventStore } from './events';
import type { EventStore } from './events';
import { createMetaStore } from './meta';
import type { MetaStore } from './meta';
import { createRequestStore } from './requests';
import type { RequestStore } from './requests';
import { SCHEMA_SQL } from './schema';
import { createTaskStore } from './tasks';
import type { TaskStore } from './tasks';
import { createTransactor } from './tx';
import type { Transactor } from './tx';

export interface Database extends Transactor {
  contributors: ContributorStore;
  tasks: TaskStore;
  requests: RequestStore;
  assignments: AssignmentStore;
  events: EventStore;
  meta: MetaStore;
  close(): void;
}

/** Opens (or creates) the database at `path` and makes sure the schema is there. */
export function openDatabase(path: string): Database {
  // The journal mode is deliberately left at SQLite's default (a rollback journal), so
  // the database is exactly one file. WAL would keep -wal and -shm files beside it.
  const connection = new DatabaseSync(path);
  // Said explicitly rather than relying on the driver's default, because the schema's
  // REFERENCES clauses mean nothing without it.
  connection.exec('PRAGMA foreign_keys = ON');
  connection.exec(SCHEMA_SQL);

  const transactor = createTransactor(connection);

  return {
    contributors: createContributorStore(connection),
    tasks: createTaskStore(connection),
    requests: createRequestStore(connection),
    assignments: createAssignmentStore(connection),
    events: createEventStore(connection),
    meta: createMetaStore(connection),
    tx: transactor.tx,
    afterCommit: transactor.afterCommit,
    close: () => connection.close(),
  };
}
