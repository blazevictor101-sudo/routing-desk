import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXPERTISE_LABELS } from '../../shared/types';
import type {
  ApiErrorBody,
  Id,
  RosterApplyResult,
  RosterPreview,
  TaskEventView,
} from '../../shared/types';
import { createApp } from '../http/app';
import { createChangeFeed } from '../http/changeFeed';
import { SECOND, createTestDesk } from '../testing/desk';
import type { TestDesk } from '../testing/desk';
import { assertInvariants } from '../testing/invariants';

const HEADER = `id,name,available,${Object.values(EXPERTISE_LABELS).join(',')}`;

/** A roster file as "CSV UTF-8" from Excel: BOM, CRLF. Area cells are in header order. */
function file(...rows: string[]): Uint8Array {
  return new TextEncoder().encode(`﻿${[HEADER, ...rows].map((row) => `${row}\r\n`).join('')}`);
}

async function bodyOf<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

describe('roster upload', () => {
  let desk: TestDesk;
  let app: ReturnType<typeof createApp>;
  let ada: Id;
  let ben: Id;
  let cora: Id;

  // Ada and Ben: corporate finance. Cora: banking, unavailable.
  const ADA = '1,Ada Finch,yes,x,,,,';
  const BEN = '2,Ben Ortiz,yes,x,,,,';
  const CORA = '3,Cora Blake,no,,,,x,';

  beforeEach(() => {
    const changeFeed = createChangeFeed();
    desk = createTestDesk(changeFeed.publish);
    app = createApp({
      service: desk.service,
      readModels: desk.readModels,
      changeFeed,
      clock: desk.clock.now,
      webDistDir: join(tmpdir(), 'routing-desk-test-no-web-build'),
    });
    ada = desk.addContributor('Ada Finch', ['corporate_finance']);
    ben = desk.addContributor('Ben Ortiz', ['corporate_finance']);
    cora = desk.addContributor('Cora Blake', ['banking'], false);
  });

  afterEach(() => {
    assertInvariants(desk.db);
  });

  function post(path: string, bytes: Uint8Array): Promise<Response> {
    return Promise.resolve(
      app.request(path, {
        method: 'POST',
        headers: { 'content-type': 'text/csv' },
        body: new Uint8Array(bytes),
      }),
    );
  }

  async function preview(bytes: Uint8Array): Promise<RosterPreview> {
    const response = await post('/api/roster/preview', bytes);
    expect(response.status).toBe(200);
    return bodyOf<RosterPreview>(response);
  }

  function apply(bytes: Uint8Array, expectedRosterVersion: number): Promise<Response> {
    return post(`/api/roster/apply?expectedRosterVersion=${expectedRosterVersion}`, bytes);
  }

  /** Previews, then applies against the version the preview reported. */
  async function upload(bytes: Uint8Array): Promise<RosterApplyResult> {
    const { rosterVersion } = await preview(bytes);
    const response = await apply(bytes, rosterVersion);
    expect(response.status).toBe(200);
    return bodyOf<RosterApplyResult>(response);
  }

  const roster = () =>
    desk.readModels
      .getStateSnapshot()
      .contributors.map((c) => [c.id, c.name, c.available, c.expertise]);

  /** Events with no task, oldest first. */
  const rosterEvents = (): TaskEventView[] =>
    desk.db.events
      .listRecent(200)
      .filter((event) => event.taskId === null)
      .reverse();

  it('finds nothing to change in a download that is uploaded unchanged, and records nothing', async () => {
    const downloaded = new Uint8Array(await (await app.request('/api/roster.csv')).arrayBuffer());
    const before = roster();

    expect(await preview(downloaded)).toEqual({
      rosterVersion: 0,
      summary: { added: 0, changed: 0, markedUnavailable: 0, unchanged: 3 },
      changes: [],
      errors: [],
    });
    expect(await upload(downloaded)).toEqual({
      rosterVersion: 0,
      summary: { added: 0, changed: 0, markedUnavailable: 0, unchanged: 3 },
    });
    expect(roster()).toEqual(before);
    expect(rosterEvents()).toEqual([]);
  });

  it('previews without writing anything', async () => {
    const before = roster();

    await preview(file(ADA, '2,Benjamin Ortiz,no,x,,,x,', ',Dee Marsh,yes,,x,,,'));

    expect(roster()).toEqual(before);
    expect(rosterEvents()).toEqual([]);
    expect(desk.readModels.getRosterVersion()).toBe(0);
  });

  it('renames by id, so a rename in the spreadsheet is a rename and not a new person', async () => {
    const bytes = file(ADA, '2,Benjamin Ortiz,yes,x,,,,', CORA);

    expect((await preview(bytes)).changes).toEqual([
      {
        contributorId: ben,
        name: 'Benjamin Ortiz',
        kind: 'changed',
        rename: { from: 'Ben Ortiz', to: 'Benjamin Ortiz' },
        availability: null,
        areasAdded: [],
        areasRemoved: [],
      },
    ]);
    const result = await upload(bytes);

    expect(result.summary).toEqual({ added: 0, changed: 1, markedUnavailable: 0, unchanged: 2 });
    expect(roster()).toEqual([
      [ada, 'Ada Finch', true, ['corporate_finance']],
      [ben, 'Benjamin Ortiz', true, ['corporate_finance']],
      [cora, 'Cora Blake', false, ['banking']],
    ]);
    expect(rosterEvents().map((event) => [event.type, event.actor, event.message])).toEqual([
      ['contributor.renamed', 'operator', 'Ben Ortiz renamed to Benjamin Ortiz.'],
      [
        'roster.imported',
        'operator',
        'Roster imported from a CSV file: 0 added, 1 changed, 0 marked unavailable, 2 unchanged.',
      ],
    ]);
  });

  it('adds a row with a blank id as a new contributor', async () => {
    const bytes = file(ADA, BEN, CORA, ',Dee Marsh,yes,,x,,x,');

    expect((await preview(bytes)).changes).toEqual([
      {
        contributorId: null,
        name: 'Dee Marsh',
        kind: 'added',
        rename: null,
        availability: null,
        areasAdded: ['investment_management', 'banking'],
        areasRemoved: [],
      },
    ]);
    await upload(bytes);

    expect(roster().at(-1)).toEqual([4, 'Dee Marsh', true, ['investment_management', 'banking']]);
    expect(rosterEvents()[0]).toMatchObject({
      type: 'contributor.added',
      message: 'Dee Marsh added to the roster: Investment management, Banking.',
      data: { contributorId: 4 },
    });
  });

  it('marks someone missing from the file unavailable and never deletes them', async () => {
    const taskId = desk.createTask();
    desk.engineSelects(taskId, ben);
    desk.accept(taskId);
    const versionBefore = desk.version(taskId);
    const bytes = file(ADA, CORA);

    expect(await preview(bytes)).toMatchObject({
      summary: { added: 0, changed: 0, markedUnavailable: 1, unchanged: 2 },
      changes: [
        {
          contributorId: ben,
          name: 'Ben Ortiz',
          kind: 'marked_unavailable',
          availability: { from: true, to: false },
        },
      ],
    });
    await upload(bytes);

    expect(roster()).toContainEqual([ben, 'Ben Ortiz', false, ['corporate_finance']]);
    // Work in flight is untouched: he still holds the task, and its version did not move.
    expect(desk.detail(taskId)).toMatchObject({
      status: 'assigned',
      version: versionBefore,
      currentAssignment: { contributorName: 'Ben Ortiz', contributorAvailable: false },
    });
    expect(rosterEvents()[0]?.message).toBe(
      'Ben Ortiz marked unavailable. Their 1 active assignment is not affected.',
    );
  });

  it('applies every kind of change in one commit, with one event per change and one for the import', async () => {
    const publishedBefore = desk.publishCount();

    const result = await upload(
      file('1,Ada Finch,no,x,,x,,', '3,Cora Blake-Hayes,yes,,,,,x', ',Dee Marsh,no,,x,,,'),
    );

    expect(result).toEqual({
      rosterVersion: 7,
      summary: { added: 1, changed: 2, markedUnavailable: 1, unchanged: 0 },
    });
    expect(desk.publishCount()).toBe(publishedBefore + 1);
    expect(rosterEvents().map((event) => event.message)).toEqual([
      'Ada Finch marked unavailable.',
      "Ada Finch's expertise changed: added Financial planning. Existing assignments are not affected.",
      'Cora Blake renamed to Cora Blake-Hayes.',
      'Cora Blake-Hayes marked available.',
      "Cora Blake-Hayes's expertise changed: added Financial engineering; removed Banking. Existing assignments are not affected.",
      'Dee Marsh added to the roster: Investment management. Marked unavailable.',
      'Ben Ortiz marked unavailable.',
      'Roster imported from a CSV file: 1 added, 2 changed, 1 marked unavailable, 0 unchanged.',
    ]);
    expect(rosterEvents().at(-1)).toMatchObject({
      type: 'roster.imported',
      data: { added: 1, changed: 2, markedUnavailable: 1, unchanged: 0 },
    });
  });

  it('rejects the whole file for one invalid row, and changes nothing', async () => {
    const before = roster();
    const bytes = file('1,Ada Finch-Lowe,no,x,,,,', '2,Ben Ortiz,perhaps,x,,,,', CORA);

    expect(await preview(bytes)).toEqual({
      rosterVersion: 0,
      summary: { added: 0, changed: 0, markedUnavailable: 0, unchanged: 0 },
      changes: [],
      errors: [
        {
          row: 3,
          column: 'available',
          message: '"perhaps" is not a valid value for available. Use yes or no.',
        },
      ],
    });
    const response = await apply(bytes, 0);

    expect(response.status).toBe(400);
    expect(await bodyOf<ApiErrorBody>(response)).toEqual({
      error: { code: 'validation', message: 'The roster file has errors, so nothing was imported.' },
      rosterErrors: [
        {
          row: 3,
          column: 'available',
          message: '"perhaps" is not a valid value for available. Use yes or no.',
        },
      ],
    });
    expect(roster()).toEqual(before);
    expect(rosterEvents()).toEqual([]);
    expect(desk.readModels.getRosterVersion()).toBe(0);
  });

  it('rejects an id that does not exist, naming the row', async () => {
    const { errors, changes } = await preview(file(ADA, BEN, CORA, '9,Dee Marsh,yes,x,,,,'));

    expect(changes).toEqual([]);
    expect(errors).toEqual([
      {
        row: 5,
        column: 'id',
        message:
          'There is no contributor with id 9. Leave the id blank to add a new contributor, or use the id from a downloaded roster.',
      },
    ]);
  });

  it('rejects a duplicate id and a duplicate name in the file, naming the rows', async () => {
    const { errors } = await preview(file(ADA, '1,Ben Ortiz,yes,x,,,,', '3,  ada FINCH ,no,,,,x,'));

    expect(errors.map((error) => [error.row, error.column])).toEqual([
      [3, 'id'],
      [4, 'name'],
    ]);
  });

  it('rejects a new row that takes the name of someone who is not in the file', async () => {
    // The classic slip: the id column was cleared, so everyone would be "new".
    const { errors } = await preview(file(ADA, ',ben ortiz,yes,x,,,,', CORA));

    expect(errors).toEqual([
      {
        row: 3,
        column: 'name',
        message: `The name "ben ortiz" already belongs to contributor ${ben}, who is not in this file. Put ${ben} in the id column to update them, or use a different name.`,
      },
    ]);
  });

  it('decodes a windows-1252 file, so "Tomás" arrives as "Tomás"', async () => {
    // Excel's plain "CSV (Comma delimited)" on Windows: no BOM, one byte per character.
    const text = [HEADER, ADA, BEN, CORA, ',Tomás Herrera,yes,,,,,x'].join('\r\n');
    const bytes = Uint8Array.from(text, (char) => char.charCodeAt(0));
    expect(bytes).toContain(0xe1);

    await upload(bytes);

    expect(roster().at(-1)).toEqual([4, 'Tomás Herrera', true, ['financial_engineering']]);
  });

  it('reads a semicolon-delimited file', async () => {
    const semicolons = new TextEncoder().encode(
      [HEADER, ADA, '2,Ben Ortiz,no,x,,,x,', CORA].map((row) => row.replaceAll(',', ';')).join('\r\n'),
    );

    await upload(semicolons);

    expect(roster()).toContainEqual([ben, 'Ben Ortiz', false, ['corporate_finance', 'banking']]);
  });

  it('reads a quoted field that contains a comma', async () => {
    await upload(file(ADA, '2,"Ortiz, Ben ""Benny""",yes,x,,,,', CORA));

    expect(roster()).toContainEqual([ben, 'Ortiz, Ben "Benny"', true, ['corporate_finance']]);
  });

  it('refuses a stale preview with 409: the roster changed since, so preview again', async () => {
    const bytes = file(ADA, '2,Benjamin Ortiz,yes,x,,,,', CORA);
    const { rosterVersion } = await preview(bytes);
    desk.service.setContributorAvailability(ada, false);

    const response = await apply(bytes, rosterVersion);

    expect(response.status).toBe(409);
    expect(await bodyOf<ApiErrorBody>(response)).toEqual({
      error: {
        code: 'version_conflict',
        message:
          'The roster changed since this file was previewed, so nothing was imported. Preview the file again to see what it would do now.',
      },
    });
    expect(desk.readModels.getContributor(ben)?.name).toBe('Ben Ortiz');

    // Previewing the same file again shows what it would do now, and can be applied.
    const again = await preview(bytes);
    expect(again.changes.map((change) => [change.name, change.availability])).toEqual([
      ['Ada Finch', { from: false, to: true }],
      ['Benjamin Ortiz', null],
    ]);
    expect((await apply(bytes, again.rosterVersion)).status).toBe(200);
  });

  it('refuses a stale preview with 409 even when the change is what made the file invalid', async () => {
    // Two tabs preview the same file, which adds Dee. One applies it. For the other, Dee
    // now exists, so the same file no longer validates — but what that operator needs to
    // hear is "the roster changed, preview again", not errors they were never shown.
    const bytes = file(ADA, BEN, CORA, ',Dee Marsh,yes,,x,,x,');
    const { rosterVersion } = await preview(bytes);
    await upload(bytes);

    const response = await apply(bytes, rosterVersion);

    expect(response.status).toBe(409);
    expect((await bodyOf<ApiErrorBody>(response)).error.code).toBe('version_conflict');
  });

  it('needs the roster version the preview returned', async () => {
    const bytes = file(ADA, BEN, CORA);

    const missing = await post('/api/roster/apply', bytes);
    const garbled = await post('/api/roster/apply?expectedRosterVersion=latest', bytes);

    expect(missing.status).toBe(400);
    expect(garbled.status).toBe(400);
    expect((await bodyOf<ApiErrorBody>(missing)).error.message).toContain('expectedRosterVersion');
  });

  it('rejects an oversized file with a clear message', async () => {
    const { errors } = await preview(new Uint8Array(1_048_577));

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ row: null, column: null });
    expect(errors[0]?.message).toContain('larger than 1 MB');
  });

  it('leaves a pending request alone, and rejects its answer as stale if the pick lost the area', async () => {
    const taskId = desk.createTask();
    desk.clock.advance(5 * SECOND);

    // Ada moves from corporate finance to banking while the engine is still thinking.
    await upload(file('1,Ada Finch,yes,,,,x,', BEN, CORA));
    expect(desk.detail(taskId)).toMatchObject({
      status: 'routing',
      version: 1,
      currentRequest: { candidateCount: 2 },
    });

    desk.clock.advance(5 * SECOND);
    desk.engineSelects(taskId, ada);

    const task = desk.detail(taskId);
    expect(task).toMatchObject({
      status: 'needs_attention',
      attentionReason: 'stale_match',
      attentionDetail:
        'Attempt 1: the engine picked Ada Finch, whose Corporate finance expertise was removed while routing was pending',
    });
    expect(task.requests[0]).toMatchObject({ status: 'rejected_stale' });
    expect(task.events.at(-1)?.data).toMatchObject({ problem: 'lacks_expertise' });
  });
});
