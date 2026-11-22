/**
 * What the roster upload dialog says. Everything it decides — which of its states it is
 * in, whether Apply is offered, how each change reads — is here, as plain functions of
 * what the server answered.
 */
import { EXPERTISE_LABELS } from '../../../shared/types';
import type {
  Expertise,
  RosterApplyResult,
  RosterChange,
  RosterError,
  RosterPreview,
  RosterSummary,
} from '../../../shared/types';
import { ApiError } from '../api/client';
import { countOf } from './wording';

/** One problem in the file, with where it is in the spreadsheet. */
export interface RosterErrorLine {
  where: string;
  message: string;
}

/** What applying the file would do to one contributor, as sentences. */
export interface RosterPersonChange {
  key: string;
  /** The name after the change. */
  name: string;
  lines: string[];
}

export type RosterDialogView =
  /** Waiting for the server's preview. */
  | { kind: 'checking' }
  /** The file cannot be applied, or a call failed. No Apply button. */
  | { kind: 'rejected'; message: string; errors: RosterErrorLine[] }
  | { kind: 'no_changes'; message: string }
  /** The only state that offers Apply. */
  | { kind: 'changes'; summary: string; people: RosterPersonChange[]; isApplying: boolean }
  /** The roster moved on since the preview (409). Offers to preview the same file again. */
  | { kind: 'roster_changed'; message: string }
  | { kind: 'applied'; message: string };

/** The part of a mutation's state the dialog reads. */
export interface RosterCallState<Result> {
  isPending: boolean;
  error: unknown;
  data: Result | undefined;
}

export function rosterDialogView(
  preview: RosterCallState<RosterPreview>,
  apply: RosterCallState<RosterApplyResult>,
): RosterDialogView {
  if (apply.data) return { kind: 'applied', message: summariseApplied(apply.data.summary) };

  if (apply.error) {
    // The import is conditional on the roster that was previewed. Applying the same
    // file to a different roster would do something the operator has not seen.
    if (apply.error instanceof ApiError && apply.error.code === 'version_conflict') {
      return {
        kind: 'roster_changed',
        message: 'The roster changed after this preview was made, so nothing was applied.',
      };
    }
    return rejected('The roster was not changed.', apply.error);
  }

  if (preview.error) return rejected('The file could not be checked.', preview.error);
  if (preview.isPending || !preview.data) return { kind: 'checking' };

  const { errors, changes, summary } = preview.data;
  if (errors.length > 0) {
    return {
      kind: 'rejected',
      // All or nothing: one bad row rejects the whole file.
      message: `This file cannot be applied: it has ${countOf(errors.length, 'problem')}. Nothing was changed.`,
      errors: errors.map(describeRosterError),
    };
  }
  if (changes.length === 0) {
    return { kind: 'no_changes', message: 'The file matches the current roster.' };
  }
  return {
    kind: 'changes',
    summary: summarisePreview(summary),
    people: changes.map(describeRosterChange),
    isApplying: apply.isPending,
  };
}

function rejected(whatFailed: string, error: unknown): RosterDialogView {
  const why = error instanceof Error ? error.message : 'The reason is unknown.';
  const rosterErrors = error instanceof ApiError ? (error.rosterErrors ?? []) : [];
  return {
    kind: 'rejected',
    message: `${whatFailed} ${why}`,
    errors: rosterErrors.map(describeRosterError),
  };
}

/** Rows and columns as the spreadsheet shows them: the header is row 1. */
export function describeRosterError(error: RosterError): RosterErrorLine {
  const { row, column, message } = error;
  if (row !== null && column !== null) return { where: `Row ${row}, column "${column}"`, message };
  if (row !== null) return { where: `Row ${row}`, message };
  if (column !== null) return { where: `Column "${column}"`, message };
  return { where: 'Whole file', message };
}

export function describeRosterChange(change: RosterChange): RosterPersonChange {
  return {
    // A new contributor has no id yet; names are unique within a valid file.
    key: change.contributorId === null ? `new-${change.name}` : `id-${change.contributorId}`,
    name: change.name,
    lines: changeLines(change),
  };
}

function changeLines(change: RosterChange): string[] {
  const availability = (available: boolean) => (available ? 'Available' : 'Unavailable');

  switch (change.kind) {
    case 'marked_unavailable':
      return [
        'Not in the file — will be marked unavailable. Nobody is deleted: their assignments and history stay.',
      ];

    case 'added': {
      const lines = [
        change.areasAdded.length > 0
          ? `New contributor with ${listAreas(change.areasAdded)}.`
          : 'New contributor.',
      ];
      if (change.availability) {
        lines.push(`Starts ${availability(change.availability.to).toLowerCase()}.`);
      }
      return lines;
    }

    case 'changed': {
      const lines: string[] = [];
      if (change.rename) lines.push(`Renamed from ${change.rename.from} to ${change.rename.to}.`);
      if (change.areasAdded.length > 0) lines.push(`Adds ${listAreas(change.areasAdded)}.`);
      if (change.areasRemoved.length > 0) lines.push(`Removes ${listAreas(change.areasRemoved)}.`);
      if (change.availability) {
        lines.push(
          `${availability(change.availability.from)} → ${availability(change.availability.to)}.`,
        );
      }
      return lines;
    }
  }
}

/** "Applying this file will add 1 contributor, change 2 and mark 1 unavailable. 5 stay as they are." */
export function summarisePreview(summary: RosterSummary): string {
  const actions = [
    { verb: 'add', count: summary.added, after: '' },
    { verb: 'change', count: summary.changed, after: '' },
    { verb: 'mark', count: summary.markedUnavailable, after: ' unavailable' },
  ]
    .filter((action) => action.count > 0)
    // Only the first count needs its noun; after that "contributors" is understood.
    .map((action, index) => {
      const count = index === 0 ? countOf(action.count, 'contributor') : String(action.count);
      return `${action.verb} ${count}${action.after}`;
    });
  if (actions.length === 0) return 'Applying this file will change nothing.';

  const sentence = `Applying this file will ${listOf(actions)}.`;
  if (summary.unchanged === 0) return sentence;
  return `${sentence} ${summary.unchanged} ${summary.unchanged === 1 ? 'stays' : 'stay'} as they are.`;
}

export function summariseApplied(summary: RosterSummary): string {
  const done = [
    { count: summary.added, what: 'added' },
    { count: summary.changed, what: 'changed' },
    { count: summary.markedUnavailable, what: 'marked unavailable' },
  ]
    .filter((entry) => entry.count > 0)
    .map((entry) => `${entry.count} ${entry.what}`);
  return done.length === 0
    ? 'The roster was already up to date.'
    : `The roster was updated: ${done.join(', ')}.`;
}

function listAreas(areas: readonly Expertise[]): string {
  return listOf(areas.map((area) => EXPERTISE_LABELS[area]));
}

/** "A", "A and B", "A, B and C". */
function listOf(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
