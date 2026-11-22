import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXPERTISE_LABELS } from '../../shared/types';
import type { Id } from '../../shared/types';
import { createApp } from '../http/app';
import { createChangeFeed } from '../http/changeFeed';
import { createTestDesk } from '../testing/desk';
import type { TestDesk } from '../testing/desk';
import { assertInvariants } from '../testing/invariants';
import { parseRosterCsv } from './csv';
import { planRoster } from './plan';

describe('GET /api/roster.csv', () => {
  let desk: TestDesk;
  let app: ReturnType<typeof createApp>;
  let ada: Id;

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
    ada = desk.addContributor('Ada Finch', ['corporate_finance', 'banking']);
    desk.addContributor('Tomás "Tom" Herrera, CFA', ['financial_engineering'], false);
  });

  afterEach(() => {
    assertInvariants(desk.db);
  });

  async function download(): Promise<Response> {
    return app.request('/api/roster.csv');
  }

  it('is an attachment named roster.csv, in UTF-8 with a BOM and CRLF line endings', async () => {
    const response = await download();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="roster.csv"');
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes.slice(3));
    const labels = Object.values(EXPERTISE_LABELS).join(',');
    expect(text).toBe(
      [
        `id,name,available,${labels}`,
        `${ada},Ada Finch,yes,x,,,x,`,
        // RFC 4180: quoted because of the comma, with the quotes inside doubled.
        '2,"Tomás ""Tom"" Herrera, CFA",no,,,,,x',
        '',
      ].join('\r\n'),
    );
  });

  it('reads back as the roster it was written from: uploading it unchanged would change nothing', async () => {
    const bytes = new Uint8Array(await (await download()).arrayBuffer());

    const parsed = parseRosterCsv(bytes);
    if (!parsed.ok) throw new Error(`The download did not parse: ${JSON.stringify(parsed.errors)}`);
    const plan = planRoster(parsed.rows, desk.readModels.getStateSnapshot().contributors);

    expect(plan).toEqual({
      summary: { added: 0, changed: 0, markedUnavailable: 0, unchanged: 2 },
      changes: [],
      steps: [],
      errors: [],
    });
  });

  it('shows the roster as it is now, after an edit', async () => {
    desk.service.updateContributor(ada, { available: false, expertise: ['investment_management'] });

    const text = await (await download()).text();

    expect(text).toContain(`${ada},Ada Finch,no,,x,,,\r\n`);
  });
});

describe('the roster version', () => {
  let desk: TestDesk;
  let ada: Id;

  beforeEach(() => {
    desk = createTestDesk();
    ada = desk.addContributor('Ada Finch', ['corporate_finance']);
  });

  it('starts at 0 and moves with every contributor change, and only with a change', () => {
    expect(desk.readModels.getRosterVersion()).toBe(0);

    desk.service.setContributorAvailability(ada, false);
    expect(desk.readModels.getRosterVersion()).toBe(1);

    desk.service.updateContributor(ada, { expertise: ['corporate_finance', 'banking'] });
    expect(desk.readModels.getRosterVersion()).toBe(2);

    // Neither of these changes anything.
    desk.service.setContributorAvailability(ada, false);
    desk.service.updateContributor(ada, { expertise: ['banking', 'corporate_finance'] });
    expect(desk.readModels.getRosterVersion()).toBe(2);
  });

  it('does not move for anything that happens to a task', () => {
    const taskId = desk.createTask();
    desk.engineSelects(taskId, ada);
    desk.accept(taskId);
    desk.service.completeTask(taskId, desk.version(taskId));

    expect(desk.readModels.getRosterVersion()).toBe(0);
  });

  it('does not move when the change is refused', () => {
    expect(() => desk.service.updateContributor(ada, { available: false, expertise: [] })).toThrow();

    expect(desk.readModels.getRosterVersion()).toBe(0);
    expect(desk.readModels.getContributor(ada)).toMatchObject({ available: true });
  });
});
