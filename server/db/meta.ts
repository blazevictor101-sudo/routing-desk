import type { DatabaseSync } from 'node:sqlite';
import { readNumber } from './columns';

const ROSTER_VERSION = 'roster_version';

export type MetaStore = ReturnType<typeof createMetaStore>;

/** Single values about the database as a whole. Today there is one: the roster version. */
export function createMetaStore(connection: DatabaseSync) {
  const getStatement = connection.prepare('SELECT value FROM meta WHERE key = ?');
  // The row is created by the first bump rather than by the schema, so that opening an
  // existing database still writes nothing.
  const bumpStatement = connection.prepare(
    `INSERT INTO meta (key, value) VALUES (?, 1)
     ON CONFLICT (key) DO UPDATE SET value = value + 1`,
  );

  return {
    /** How many times the roster has changed. 0 until the first change. */
    rosterVersion(): number {
      const row = getStatement.get(ROSTER_VERSION);
      return row ? readNumber(row, 'value') : 0;
    },

    bumpRosterVersion(): void {
      bumpStatement.run(ROSTER_VERSION);
    },
  };
}
