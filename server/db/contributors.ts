import type { DatabaseSync } from 'node:sqlite';
import type { Expertise, Id } from '../../shared/types';
import { readBoolean, readJson, readNumber, readString } from './columns';
import type { Row } from './columns';
import { expertiseListSchema } from './jsonColumns';

export interface ContributorRecord {
  id: Id;
  name: string;
  expertise: Expertise[];
  /** Gates new offers only; never touches assignments already made. */
  available: boolean;
}

export interface NewContributor {
  name: string;
  expertise: Expertise[];
  available: boolean;
}

const COLUMNS = 'id, name, expertise, available';

function toContributorRecord(row: Row): ContributorRecord {
  return {
    id: readNumber(row, 'id'),
    name: readString(row, 'name'),
    expertise: readJson(row, 'expertise', expertiseListSchema),
    available: readBoolean(row, 'available'),
  };
}

export type ContributorStore = ReturnType<typeof createContributorStore>;

export function createContributorStore(connection: DatabaseSync) {
  const insertStatement = connection.prepare(
    'INSERT INTO contributors (name, expertise, available) VALUES (:name, :expertise, :available)',
  );
  const getStatement = connection.prepare(`SELECT ${COLUMNS} FROM contributors WHERE id = ?`);
  const listStatement = connection.prepare(`SELECT ${COLUMNS} FROM contributors ORDER BY id`);
  const countStatement = connection.prepare('SELECT COUNT(*) AS total FROM contributors');
  const setAvailableStatement = connection.prepare(
    'UPDATE contributors SET available = :available WHERE id = :id',
  );
  const setExpertiseStatement = connection.prepare(
    'UPDATE contributors SET expertise = :expertise WHERE id = :id',
  );
  const setNameStatement = connection.prepare('UPDATE contributors SET name = :name WHERE id = :id');

  return {
    insert(contributor: NewContributor): Id {
      const result = insertStatement.run({
        name: contributor.name,
        expertise: JSON.stringify(contributor.expertise),
        available: contributor.available ? 1 : 0,
      });
      return Number(result.lastInsertRowid);
    },

    get(id: Id): ContributorRecord | undefined {
      const row = getStatement.get(id);
      return row ? toContributorRecord(row) : undefined;
    },

    /** In the order they were added, which is the order they are shown in. */
    list(): ContributorRecord[] {
      return listStatement.all().map(toContributorRecord);
    },

    count(): number {
      const row = countStatement.get();
      return row ? readNumber(row, 'total') : 0;
    },

    setAvailable(id: Id, available: boolean): void {
      setAvailableStatement.run({ id, available: available ? 1 : 0 });
    },

    setExpertise(id: Id, expertise: readonly Expertise[]): void {
      setExpertiseStatement.run({ id, expertise: JSON.stringify(expertise) });
    },

    setName(id: Id, name: string): void {
      setNameStatement.run({ id, name });
    },
  };
}
