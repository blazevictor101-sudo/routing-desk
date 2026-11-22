/**
 * What an uploaded roster means for the contributors already stored. Pure: rows and the
 * current roster in, a list of changes or a list of errors out. Nothing here writes — the
 * preview shows this plan and the import applies exactly the same one.
 *
 * Three rules shape it:
 * - a row is matched by id when it has one, so a rename in the spreadsheet is a rename and
 *   not a new person; a row with a blank id is a new contributor;
 * - someone missing from the file is marked unavailable, never deleted, because
 *   assignments and events refer to them;
 * - any error rejects the whole file.
 */
import { EXPERTISE_AREAS } from '../../shared/types';
import type {
  Expertise,
  Id,
  RosterChange,
  RosterError,
  RosterSummary,
} from '../../shared/types';
import type { RosterRecord, RosterRow } from './csv';

/** One thing the import will do. The domain service applies these in order. */
export type RosterStep =
  | { kind: 'add'; name: string; available: boolean; expertise: Expertise[] }
  | {
      kind: 'update';
      contributorId: Id;
      /** Each is null when that part of the contributor stays as it is. */
      name: string | null;
      available: boolean | null;
      expertise: Expertise[] | null;
    };

export interface RosterPlan {
  summary: RosterSummary;
  /** For the operator: one entry per contributor the file would change. */
  changes: RosterChange[];
  /** For the service: the same changes as instructions. Empty when there are errors. */
  steps: RosterStep[];
  errors: RosterError[];
}

const NOTHING: RosterSummary = { added: 0, changed: 0, markedUnavailable: 0, unchanged: 0 };

const nameKey = (name: string): string => name.trim().toLowerCase();

function inVocabularyOrder(areas: readonly Expertise[]): Expertise[] {
  return EXPERTISE_AREAS.filter((area) => areas.includes(area));
}

export function planRoster(
  rows: readonly RosterRow[],
  current: readonly RosterRecord[],
): RosterPlan {
  const currentById = new Map(current.map((contributor) => [contributor.id, contributor]));
  const idsInFile = new Set(rows.flatMap((row) => (row.id === null ? [] : [row.id])));
  // The parser has already refused two rows with one name. What it cannot see is a row
  // that takes the name of someone who is not in the file and so keeps theirs.
  const keptNames = new Map(
    current
      .filter((contributor) => !idsInFile.has(contributor.id))
      .map((contributor) => [nameKey(contributor.name), contributor]),
  );

  const errors: RosterError[] = [];
  const changes: RosterChange[] = [];
  const steps: RosterStep[] = [];
  const summary: RosterSummary = { ...NOTHING };

  for (const row of rows) {
    const existing = row.id === null ? undefined : currentById.get(row.id);
    if (row.id !== null && existing === undefined) {
      errors.push({
        row: row.rowNumber,
        column: 'id',
        message: `There is no contributor with id ${row.id}. Leave the id blank to add a new contributor, or use the id from a downloaded roster.`,
      });
      continue;
    }
    const sameName = keptNames.get(nameKey(row.name));
    if (sameName !== undefined) {
      errors.push({
        row: row.rowNumber,
        column: 'name',
        message: `The name "${row.name}" already belongs to contributor ${sameName.id}, who is not in this file. Put ${sameName.id} in the id column to update them, or use a different name.`,
      });
      continue;
    }

    const expertise = inVocabularyOrder(row.expertise);
    if (existing === undefined) {
      summary.added += 1;
      steps.push({ kind: 'add', name: row.name, available: row.available, expertise });
      changes.push({
        contributorId: null,
        name: row.name,
        kind: 'added',
        rename: null,
        // A new contributor has no "before" to compare with.
        availability: null,
        areasAdded: expertise,
        areasRemoved: [],
      });
      continue;
    }

    const renamed = existing.name !== row.name;
    const availabilityChanged = existing.available !== row.available;
    const areasAdded = expertise.filter((area) => !existing.expertise.includes(area));
    const areasRemoved = inVocabularyOrder(existing.expertise).filter(
      (area) => !expertise.includes(area),
    );
    const areasChanged = areasAdded.length > 0 || areasRemoved.length > 0;
    if (!renamed && !availabilityChanged && !areasChanged) {
      summary.unchanged += 1;
      continue;
    }

    summary.changed += 1;
    steps.push({
      kind: 'update',
      contributorId: existing.id,
      name: renamed ? row.name : null,
      available: availabilityChanged ? row.available : null,
      expertise: areasChanged ? expertise : null,
    });
    changes.push({
      contributorId: existing.id,
      name: row.name,
      kind: 'changed',
      rename: renamed ? { from: existing.name, to: row.name } : null,
      availability: availabilityChanged ? { from: existing.available, to: row.available } : null,
      areasAdded,
      areasRemoved,
    });
  }

  for (const contributor of current) {
    if (idsInFile.has(contributor.id)) continue;
    // Already unavailable: leaving them out of the file asks for nothing new.
    if (!contributor.available) {
      summary.unchanged += 1;
      continue;
    }
    summary.markedUnavailable += 1;
    steps.push({
      kind: 'update',
      contributorId: contributor.id,
      name: null,
      available: false,
      expertise: null,
    });
    changes.push({
      contributorId: contributor.id,
      name: contributor.name,
      kind: 'marked_unavailable',
      rename: null,
      availability: { from: true, to: false },
      areasAdded: [],
      areasRemoved: [],
    });
  }

  // Any error rejects the whole file, so a plan with errors proposes nothing.
  if (errors.length > 0) return { summary: { ...NOTHING }, changes: [], steps: [], errors };
  return { summary, changes, steps, errors };
}
