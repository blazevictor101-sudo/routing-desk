import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildQueue } from '../../shared/queue';
import { EXPERTISE_AREAS } from '../../shared/types';
import type { TaskDetail } from '../../shared/types';
import { APP_CONFIG } from '../config';
import { HOUR, MINUTE, SECOND, T0, createTestDesk } from '../testing/desk';
import type { TestDesk } from '../testing/desk';
import { serializeRosterCsv } from '../roster/csv';
import { assertInvariants } from '../testing/invariants';
import { readDefaultRoster } from '../testing/roster';
import { InvalidRosterFile, seedDatabase } from './seed';

describe('seed', () => {
  // The desk's own service stands in for the server's live one: its clock sits at boot
  // time and its ManualEngine shows which requests the real engine would have been given.
  let desk: TestDesk;

  const skipped: string[] = [];

  function seed(rosterCsv: Uint8Array = readDefaultRoster()): number {
    return seedDatabase({
      db: desk.db,
      liveService: desk.service,
      bootTime: T0,
      rosterCsv,
      log: (line) => skipped.push(line),
    });
  }

  /** The default roster with one line of its text replaced. */
  function rosterWith(line: string, replacement: string): Uint8Array {
    const text = new TextDecoder().decode(readDefaultRoster());
    if (!text.includes(line)) throw new Error(`Test: the default roster has no line "${line}".`);
    return new TextEncoder().encode(text.replace(line, replacement));
  }

  function taskTitled(title: string): TaskDetail {
    const summary = desk.readModels.getStateSnapshot().tasks.find((task) => task.title === title);
    if (!summary) throw new Error(`Test: the seed did not create "${title}".`);
    return desk.detail(summary.id);
  }

  beforeEach(() => {
    desk = createTestDesk();
    skipped.length = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    assertInvariants(desk.db);
  });

  it('creates the eight contributors, with one of the two financial engineers unavailable', () => {
    seed();

    const contributors = desk.readModels.getStateSnapshot().contributors;

    expect(contributors.map((contributor) => [contributor.name, contributor.expertise])).toEqual([
      ['Priya Raman', ['corporate_finance', 'financial_planning']],
      ['Marcus Oyelaran', ['investment_management', 'banking']],
      ['Sofia Lindqvist', ['corporate_finance', 'banking']],
      ['Daniel Cho', ['investment_management', 'financial_planning']],
      ['Amara Nwosu', ['investment_management']],
      ['Tomás Herrera', ['corporate_finance', 'financial_engineering']],
      ['Hannah Weiss', ['financial_engineering']],
      ['Kenji Watanabe', ['financial_planning', 'banking']],
    ]);
    expect(contributors.filter((contributor) => !contributor.available).map((c) => c.name)).toEqual([
      'Hannah Weiss',
    ]);
    const perArea = EXPERTISE_AREAS.map((area) => [
      area,
      contributors.filter((contributor) => contributor.expertise.includes(area)).length,
    ]);
    expect(perArea).toEqual([
      ['corporate_finance', 3],
      ['investment_management', 3],
      ['financial_planning', 3],
      ['banking', 3],
      ['financial_engineering', 2],
    ]);
  });

  it('loads the roster from seed/roster.csv through the import path, so a download gives the file back', () => {
    seed();

    const { contributors } = desk.readModels.getStateSnapshot();
    // Byte for byte: the committed file is what GET /api/roster.csv returns after a fresh seed.
    expect(Buffer.from(serializeRosterCsv(contributors)).equals(Buffer.from(readDefaultRoster()))).toBe(
      true,
    );
    // Straight from the store: the activity feed carries only the newest events.
    const rosterEvents = desk.db.events
      .listRecent(500)
      .filter((event) => event.taskId === null)
      .reverse();
    expect(rosterEvents.map((event) => event.type)).toEqual([
      ...contributors.map(() => 'contributor.added'),
      'roster.imported',
    ]);
    expect(rosterEvents[5]).toMatchObject({
      actor: 'operator',
      message: 'Tomás Herrera added to the roster: Corporate finance, Financial engineering.',
    });
    expect(rosterEvents[6]?.message).toBe(
      'Hannah Weiss added to the roster: Financial engineering. Marked unavailable.',
    );
    expect(rosterEvents.at(-1)).toMatchObject({
      message: 'Roster imported from a CSV file: 8 added, 0 changed, 0 marked unavailable, 0 unchanged.',
      data: { added: 8, changed: 0, markedUnavailable: 0, unchanged: 0 },
      // Before the oldest story, so the feed reads in the order things happened.
      at: T0 - 27 * HOUR,
    });
    expect(desk.readModels.getRosterVersion()).toBe(8);
    expect(skipped).toEqual([]);
  });

  it('skips a story whose people the roster no longer has, with one line saying why', () => {
    const count = seed(
      rosterWith('3,Sofia Lindqvist,yes,x,,,x,', '3,Sofia Lindqvist,yes,x,,,,'),
    );

    expect(count).toBe(8);
    expect(skipped).toEqual([
      "Seed story 'Audit the KYC refresh backlog' skipped: roster has no Sofia Lindqvist with Banking.",
    ]);
    const titles = desk.readModels.getStateSnapshot().tasks.map((task) => task.title);
    expect(titles).not.toContain('Audit the KYC refresh backlog');
    expect(titles).toContain('Check covenant compliance on the Q3 credit facility');
  });

  it('skips a story whose person is unavailable or gone, and still seeds the rest', () => {
    const count = seed(
      rosterWith('8,Kenji Watanabe,yes,,,x,x,', '8,Kenji Watanabe,no,,,x,x,'),
    );

    expect(count).toBe(8);
    expect(skipped).toEqual([
      "Seed story 'Check covenant compliance on the Q3 credit facility' skipped: Kenji Watanabe is marked unavailable in the roster.",
    ]);
  });

  it('stops with the parser’s errors, readably, when the roster file is invalid, and seeds nothing', () => {
    const broken = rosterWith('5,Amara Nwosu,yes,,x,,,', '5,,maybe,,x,,,');

    let thrown: unknown;
    try {
      seed(broken);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(InvalidRosterFile);
    expect((thrown as InvalidRosterFile).message).toBe(
      [
        'The default roster file cannot be loaded:',
        '  row 6, column "name": The name is blank. Every contributor needs a name.',
        '  row 6, column "available": "maybe" is not a valid value for available. Use yes or no.',
      ].join('\n'),
    );
    expect(desk.db.contributors.count()).toBe(0);
    expect(desk.readModels.getRosterVersion()).toBe(0);
  });

  it('creates nine tasks in the statuses the design describes', () => {
    expect(seed()).toBe(9);

    const tasks = desk.readModels.getStateSnapshot().tasks;

    expect(
      tasks.map((task) => [
        task.title,
        task.expertise,
        task.status,
        task.attentionReason,
        task.currentAssignment?.contributorName ?? null,
      ]),
    ).toEqual([
      ['Reconcile Q3 vendor invoices', 'corporate_finance', 'completed', null, null],
      [
        'Review the rebalancing proposal for the pension mandate',
        'investment_management',
        'assigned',
        null,
        'Amara Nwosu',
      ],
      ['Audit the KYC refresh backlog', 'banking', 'needs_attention', 'declined', null],
      [
        'Build a retirement cash-flow plan for the Okafor household',
        'financial_planning',
        'assigned',
        null,
        'Daniel Cho',
      ],
      [
        'Validate the Monte Carlo pricing model for the structured note',
        'financial_engineering',
        'needs_attention',
        'no_candidates',
        null,
      ],
      ['Check covenant compliance on the Q3 credit facility', 'banking', 'offered', null, 'Kenji Watanabe'],
      ['Forecast the Q1 cash runway', 'corporate_finance', 'routing', null, null],
      ['Clean and dedupe the client account export', 'banking', 'routing', null, null],
      ['Draft the onboarding checklist for new wealth clients', 'financial_planning', 'routing', null, null],
    ]);
  });

  it('runs the backdated stories in the order they started, so no snapshot shows a later load', () => {
    seed();

    const tasks = desk.readModels.getStateSnapshot().tasks;
    const startTimes = tasks.map((task) => task.createdAt);
    expect(startTimes).toEqual([...startTimes].sort((a, b) => a - b));

    // Kenji's open offer was made 12 minutes before boot. A request sent 100 minutes
    // before boot cannot have seen it.
    const audit = taskTitled('Audit the KYC refresh backlog');
    expect(audit.requests[0]?.candidates).toEqual([
      expect.objectContaining({ name: 'Marcus Oyelaran', activeLoad: 0 }),
      expect.objectContaining({ name: 'Sofia Lindqvist', activeLoad: 0 }),
      expect.objectContaining({ name: 'Kenji Watanabe', activeLoad: 0 }),
    ]);
  });

  it('leaves every seeded task satisfying the database invariants', () => {
    seed();

    assertInvariants(desk.db);
  });

  it('backdates the closed task: created 26 hours before boot, completed 20 hours before', () => {
    seed();

    const task = taskTitled('Reconcile Q3 vendor invoices');

    expect(task).toMatchObject({
      expertise: 'corporate_finance',
      priority: 'normal',
      createdAt: T0 - 26 * HOUR,
      updatedAt: T0 - 20 * HOUR,
      version: 4,
    });
    expect(task.events.map((event) => event.message)).toEqual([
      'Task created: Corporate finance, normal priority.',
      'Attempt 1 sent to the routing engine with 3 candidates: Priya Raman, Sofia Lindqvist, Tomás Herrera.',
      'Attempt 1 answered after 0:11: selected Priya Raman. Offer sent.',
      'Priya Raman accepted after 4:10. Routing is complete.',
      'Marked completed by operator.',
    ]);
  });

  it('shows the operator taking over a pending request and the late result being ignored', () => {
    seed();

    const task = taskTitled('Review the rebalancing proposal for the pension mandate');

    expect(task).toMatchObject({ priority: 'high', createdAt: T0 - 3 * HOUR, lateSuggestion: null });
    expect(task.requests).toHaveLength(1);
    expect(task.requests[0]).toMatchObject({
      status: 'superseded',
      closedReason: 'manual_assignment',
      closedAt: T0 - 3 * HOUR + 34 * SECOND,
      returnedAt: T0 - 3 * HOUR + 43 * SECOND,
      outcome: 'match',
      selectedContributorName: 'Marcus Oyelaran',
    });
    expect(task.currentAssignment).toMatchObject({
      contributorName: 'Amara Nwosu',
      source: 'operator',
      status: 'accepted',
      respondedAt: T0 - 3 * HOUR + 34 * SECOND + 2 * MINUTE,
    });
    expect(task.events.map((event) => event.message)).toEqual([
      'Task created: Investment management, high priority.',
      'Attempt 1 sent to the routing engine with 3 candidates: Marcus Oyelaran, Daniel Cho, Amara Nwosu.',
      'Operator offered the task to Amara Nwosu while attempt 1 was still pending (0:34; usual 0:05–0:20). Attempt 1 left outstanding.',
      'Attempt 1 answered 0:09 after it was superseded: suggested Marcus Oyelaran. Ignored — the task had already moved on.',
      'Amara Nwosu accepted after 2:00. Routing is complete.',
    ]);
  });

  it('assigns the routine planning task to Daniel after a minute and a half', () => {
    seed();

    const task = taskTitled('Build a retirement cash-flow plan for the Okafor household');

    expect(task).toMatchObject({ priority: 'normal', createdAt: T0 - 95 * MINUTE });
    expect(task.currentAssignment).toMatchObject({
      contributorName: 'Daniel Cho',
      source: 'engine',
      status: 'accepted',
      createdAt: T0 - 95 * MINUTE + 8 * SECOND,
      respondedAt: T0 - 95 * MINUTE + 8 * SECOND + 90 * SECOND,
    });
  });

  it('leaves one offer unanswered for twelve minutes', () => {
    seed();

    const task = taskTitled('Check covenant compliance on the Q3 credit facility');

    expect(task.currentAssignment).toMatchObject({
      contributorName: 'Kenji Watanabe',
      status: 'offered',
      createdAt: T0 - 12 * MINUTE + 14 * SECOND,
      respondedAt: null,
    });
  });

  it('explains the declined task and the exhausted financial-engineering pool in their attention details', () => {
    seed();

    expect(taskTitled('Audit the KYC refresh backlog')).toMatchObject({
      attentionDetail: 'Declined by Sofia Lindqvist — "At capacity until Thursday"',
      createdAt: T0 - 100 * MINUTE,
      updatedAt: T0 - 100 * MINUTE + 17 * SECOND + 6 * MINUTE,
    });
    const pricing = taskTitled('Validate the Monte Carlo pricing model for the structured note');
    expect(pricing).toMatchObject({
      priority: 'high',
      attentionDetail:
        'No one left to route to: Tomás Herrera (declined earlier), Hannah Weiss (unavailable)',
      routingAttempts: 1,
      updatedAt: T0 - 35 * MINUTE + 9 * SECOND + 4 * MINUTE,
    });
    expect(pricing.events.slice(-3).map((event) => event.message)).toEqual([
      'Tomás Herrera declined after 3:00: "Conflict of interest with the issuer".',
      'Operator sent the task back to routing.',
      'Not sent to the routing engine: no one is eligible. Left out: Tomás Herrera (declined earlier), Hannah Weiss (unavailable).',
    ]);
  });

  it('submits the three live tasks at boot time and hands only their requests to the live engine', () => {
    seed();

    const live = [
      taskTitled('Forecast the Q1 cash runway'),
      taskTitled('Clean and dedupe the client account export'),
      taskTitled('Draft the onboarding checklist for new wealth clients'),
    ];

    expect(live.map((task) => [task.expertise, task.priority, task.currentRequest?.scenario])).toEqual([
      ['corporate_finance', 'high', 'never'],
      ['banking', 'low', 'realistic'],
      ['financial_planning', 'normal', 'quick_match'],
    ]);
    for (const task of live) {
      expect(task).toMatchObject({ status: 'routing', version: 1, createdAt: T0 });
    }
    // The backdated requests were answered by the script; none of them reached this engine.
    expect(desk.engine.outstanding.map((request) => request.requestId)).toEqual(
      live.map((task) => task.currentRequest?.id),
    );
  });

  it('gives every task a one-sentence description', () => {
    seed();

    for (const task of desk.readModels.getStateSnapshot().tasks) {
      expect(task.description).toMatch(/^[A-Z][^.]+\.$/);
    }
  });

  it('puts the right tasks in front of the operator at first boot', () => {
    seed();
    const { tasks } = desk.readModels.getStateSnapshot();

    const queue = buildQueue(tasks, T0, APP_CONFIG);

    expect(queue.attention.map((entry) => [entry.task.title, entry.classification.flag])).toEqual([
      ['Validate the Monte Carlo pricing model for the structured note', 'needs_decision'],
      ['Audit the KYC refresh backlog', 'needs_decision'],
      ['Check covenant compliance on the Q3 credit facility', 'offer_unanswered'],
    ]);
    expect(queue.in_flight).toHaveLength(3);
    expect(queue.assigned).toHaveLength(2);
    expect(queue.closed).toHaveLength(1);
  });

  it('notifies subscribers once for the whole seed', () => {
    seed();

    expect(desk.publishCount()).toBe(1);
  });

  it('leaves the database empty if anything in it fails', () => {
    vi.spyOn(desk.service, 'createTask').mockImplementation(() => {
      throw new Error('the live engine is unavailable');
    });

    expect(() => seed()).toThrow('the live engine is unavailable');

    expect(desk.db.contributors.count()).toBe(0);
    expect(desk.db.tasks.list()).toEqual([]);
    expect(desk.readModels.getStateSnapshot().recentEvents).toEqual([]);
    expect(desk.engine.outstanding).toEqual([]);
  });
});
