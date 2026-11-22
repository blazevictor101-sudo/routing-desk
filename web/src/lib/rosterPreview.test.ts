import { describe, expect, it } from 'vitest';
import type {
  RosterApplyResult,
  RosterChange,
  RosterPreview,
  RosterSummary,
} from '../../../shared/types';
import { ApiError } from '../api/client';
import {
  describeRosterChange,
  describeRosterError,
  rosterDialogView,
  summariseApplied,
  summarisePreview,
} from './rosterPreview';
import type { RosterCallState } from './rosterPreview';

const idle = { isPending: false, error: null, data: undefined };
const answered = <Result>(data: Result): RosterCallState<Result> => ({ ...idle, data });
const failed = (error: unknown) => ({ ...idle, error });

const summary = (counts: Partial<RosterSummary> = {}): RosterSummary => ({
  added: 0,
  changed: 0,
  markedUnavailable: 0,
  unchanged: 0,
  ...counts,
});

const change = (overrides: Partial<RosterChange> = {}): RosterChange => ({
  contributorId: 1,
  name: 'Priya Raman',
  kind: 'changed',
  rename: null,
  availability: null,
  areasAdded: [],
  areasRemoved: [],
  ...overrides,
});

const preview = (overrides: Partial<RosterPreview> = {}): RosterPreview => ({
  rosterVersion: 7,
  summary: summary(),
  changes: [],
  errors: [],
  ...overrides,
});

describe('describeRosterChange', () => {
  it('a rename by id is a rename, with both names', () => {
    const renamed = change({ name: 'Priya Raman-Shah', rename: { from: 'Priya Raman', to: 'Priya Raman-Shah' } });
    expect(describeRosterChange(renamed)).toEqual({
      key: 'id-1',
      name: 'Priya Raman-Shah',
      lines: ['Renamed from Priya Raman to Priya Raman-Shah.'],
    });
  });

  it('lists areas added and removed by their labels', () => {
    const edited = change({ areasAdded: ['banking', 'financial_engineering'], areasRemoved: ['financial_planning'] });
    expect(describeRosterChange(edited).lines).toEqual([
      'Adds Banking and Financial engineering.',
      'Removes Financial planning.',
    ]);
  });

  it('shows availability before and after', () => {
    expect(describeRosterChange(change({ availability: { from: true, to: false } })).lines).toEqual([
      'Available → Unavailable.',
    ]);
    expect(describeRosterChange(change({ availability: { from: false, to: true } })).lines).toEqual([
      'Unavailable → Available.',
    ]);
  });

  it('says in words that someone missing from the file is kept and marked unavailable', () => {
    const missing = change({ kind: 'marked_unavailable', availability: { from: true, to: false } });
    expect(describeRosterChange(missing).lines).toEqual([
      'Not in the file — will be marked unavailable. Nobody is deleted: their assignments and history stay.',
    ]);
  });

  it('a new contributor: their areas, and whether they start available', () => {
    const added = change({
      contributorId: null,
      name: 'Lee Okafor',
      kind: 'added',
      areasAdded: ['banking'],
      availability: { from: false, to: false },
    });
    expect(describeRosterChange(added)).toEqual({
      key: 'new-Lee Okafor',
      name: 'Lee Okafor',
      lines: ['New contributor with Banking.', 'Starts unavailable.'],
    });
    expect(describeRosterChange({ ...added, availability: null }).lines).toEqual([
      'New contributor with Banking.',
    ]);
  });
});

describe('describeRosterError', () => {
  it('names the row and the column the way the spreadsheet shows them', () => {
    expect(describeRosterError({ row: 4, column: 'available', message: 'Must be yes or no.' })).toEqual({
      where: 'Row 4, column "available"',
      message: 'Must be yes or no.',
    });
    expect(describeRosterError({ row: 4, column: null, message: 'm' }).where).toBe('Row 4');
    expect(describeRosterError({ row: null, column: 'Banking', message: 'm' }).where).toBe('Column "Banking"');
    expect(describeRosterError({ row: null, column: null, message: 'm' }).where).toBe('Whole file');
  });
});

describe('summaries', () => {
  it('says what applying would do, leaving out what it would not', () => {
    expect(summarisePreview(summary({ added: 1, changed: 2, markedUnavailable: 1, unchanged: 5 }))).toBe(
      'Applying this file will add 1 contributor, change 2 and mark 1 unavailable. 5 stay as they are.',
    );
    expect(summarisePreview(summary({ changed: 1, unchanged: 7 }))).toBe(
      'Applying this file will change 1 contributor. 7 stay as they are.',
    );
    expect(summarisePreview(summary({ added: 2 }))).toBe('Applying this file will add 2 contributors.');
  });

  it('says what an applied upload did', () => {
    expect(summariseApplied(summary({ added: 1, changed: 2, markedUnavailable: 1, unchanged: 5 }))).toBe(
      'The roster was updated: 1 added, 2 changed, 1 marked unavailable.',
    );
    expect(summariseApplied(summary({ unchanged: 8 }))).toBe('The roster was already up to date.');
  });
});

describe('rosterDialogView', () => {
  const twoChanges = preview({
    summary: summary({ changed: 1, markedUnavailable: 1, unchanged: 6 }),
    changes: [
      change({ areasAdded: ['banking'] }),
      change({ contributorId: 7, name: 'Hannah Weiss', kind: 'marked_unavailable' }),
    ],
  });

  it('is checking while the preview is awaited', () => {
    expect(rosterDialogView({ ...idle, isPending: true }, idle)).toEqual({ kind: 'checking' });
    expect(rosterDialogView(idle, idle)).toEqual({ kind: 'checking' });
  });

  it('a file with errors lists them and cannot be applied', () => {
    const rejected = preview({
      errors: [
        { row: 3, column: 'name', message: 'Every row needs a name.' },
        { row: null, column: 'Banking', message: 'The Banking column is missing.' },
      ],
    });
    expect(rosterDialogView(answered(rejected), idle)).toEqual({
      kind: 'rejected',
      message: 'This file cannot be applied: it has 2 problems. Nothing was changed.',
      errors: [
        { where: 'Row 3, column "name"', message: 'Every row needs a name.' },
        { where: 'Column "Banking"', message: 'The Banking column is missing.' },
      ],
    });
  });

  it('a file that matches the roster says so and has nothing to apply', () => {
    expect(rosterDialogView(answered(preview({ summary: summary({ unchanged: 8 }) })), idle)).toEqual({
      kind: 'no_changes',
      message: 'The file matches the current roster.',
    });
  });

  it('a file with changes shows the summary and each person, and can be applied', () => {
    const view = rosterDialogView(answered(twoChanges), idle);
    expect(view).toMatchObject({
      kind: 'changes',
      summary: 'Applying this file will change 1 contributor and mark 1 unavailable. 6 stay as they are.',
      isApplying: false,
    });
    expect(view.kind === 'changes' && view.people.map((person) => person.name)).toEqual([
      'Priya Raman',
      'Hannah Weiss',
    ]);
  });

  it('keeps the changes on screen, marked as applying, while the apply is in flight', () => {
    expect(rosterDialogView(answered(twoChanges), { ...idle, isPending: true })).toMatchObject({
      kind: 'changes',
      isApplying: true,
    });
  });

  it('a stale preview (409) says the roster changed and offers to preview again, not to apply', () => {
    const conflict = new ApiError(409, {
      error: { code: 'version_conflict', message: 'The roster changed since the preview.' },
    });
    expect(rosterDialogView(answered(twoChanges), failed(conflict))).toEqual({
      kind: 'roster_changed',
      message: 'The roster changed after this preview was made, so nothing was applied.',
    });
  });

  it('a file the server rejects on apply shows the same list of problems', () => {
    const invalid = new ApiError(400, {
      error: { code: 'validation', message: 'The file has 1 problem.' },
      rosterErrors: [{ row: 2, column: 'id', message: 'No contributor has id 99.' }],
    });
    expect(rosterDialogView(answered(twoChanges), failed(invalid))).toEqual({
      kind: 'rejected',
      message: 'The roster was not changed. The file has 1 problem.',
      errors: [{ where: 'Row 2, column "id"', message: 'No contributor has id 99.' }],
    });
  });

  it('a preview that could not be made says why', () => {
    expect(rosterDialogView(failed(new Error('The server could not be reached.')), idle)).toEqual({
      kind: 'rejected',
      message: 'The file could not be checked. The server could not be reached.',
      errors: [],
    });
  });

  it('after a successful apply, says what was done', () => {
    const result: RosterApplyResult = { rosterVersion: 8, summary: twoChanges.summary };
    expect(rosterDialogView(answered(twoChanges), answered(result))).toEqual({
      kind: 'applied',
      message: 'The roster was updated: 1 changed, 1 marked unavailable.',
    });
  });
});
