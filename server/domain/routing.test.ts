import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DAY, HOUR, MINUTE, SECOND, T0, createTestDesk } from '../testing/desk';
import type { TestDesk } from '../testing/desk';
import { assertInvariants } from '../testing/invariants';

describe('automatic routing', () => {
  let desk: TestDesk;

  beforeEach(() => {
    desk = createTestDesk();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    assertInvariants(desk.db);
  });

  it('takes a task from creation through match, offer and acceptance to completion', () => {
    const ada = desk.addContributor('Ada Finch', ['corporate_finance']);
    const ben = desk.addContributor('Ben Ortiz', ['corporate_finance']);
    desk.addContributor('Dee Marsh', ['financial_engineering']);

    const taskId = desk.createTask({ expertise: 'corporate_finance', priority: 'high' });

    const routing = desk.detail(taskId);
    expect(routing).toMatchObject({ status: 'routing', version: 1, routingAttempts: 1 });
    expect(routing.currentRequest).toMatchObject({ attempt: 1, candidateCount: 2, startedAt: T0 });
    expect(desk.engine.outstanding).toEqual([
      { requestId: desk.pendingRequestId(taskId), candidateIds: [ada, ben], scenario: 'realistic' },
    ]);

    desk.clock.advance(11 * SECOND);
    desk.engineSelects(taskId, ada);

    const offered = desk.detail(taskId);
    expect(offered).toMatchObject({ status: 'offered', version: 2, currentRequest: null });
    expect(offered.currentAssignment).toMatchObject({
      contributorName: 'Ada Finch',
      status: 'offered',
      source: 'engine',
      createdAt: T0 + 11 * SECOND,
    });
    expect(offered.requests[0]).toMatchObject({
      status: 'applied',
      outcome: 'match',
      selectedContributorName: 'Ada Finch',
      returnedAt: T0 + 11 * SECOND,
      closedAt: T0 + 11 * SECOND,
      closedReason: null,
    });

    desk.clock.advance(4 * MINUTE + 10 * SECOND);
    desk.accept(taskId);

    const assigned = desk.detail(taskId);
    expect(assigned).toMatchObject({ status: 'assigned', version: 3 });
    expect(assigned.currentAssignment).toMatchObject({
      status: 'accepted',
      respondedAt: T0 + 4 * MINUTE + 21 * SECOND,
    });

    desk.clock.advance(2 * HOUR);
    desk.service.completeTask(taskId, 3);

    const completed = desk.detail(taskId);
    expect(completed).toMatchObject({
      status: 'completed',
      version: 4,
      currentAssignment: null,
      updatedAt: desk.clock.now(),
    });
    expect(completed.assignments[0]).toMatchObject({
      status: 'completed',
      endedAt: desk.clock.now(),
    });
    expect(completed.events.map((event) => [event.actor, event.type, event.message])).toEqual([
      ['operator', 'task.created', 'Task created: Corporate finance, high priority.'],
      [
        'system',
        'routing.started',
        'Attempt 1 sent to the routing engine with 2 candidates: Ada Finch, Ben Ortiz.',
      ],
      ['engine', 'routing.matched', 'Attempt 1 answered after 0:11: selected Ada Finch. Offer sent.'],
      ['contributor', 'assignment.accepted', 'Ada Finch accepted after 4:10. Routing is complete.'],
      ['operator', 'task.completed', 'Marked completed by operator.'],
    ]);
  });

  it('leaves a request that never answers pending, however long it waits, and still applies a late-arriving answer', () => {
    const ada = desk.addContributor('Ada Finch', ['corporate_finance']);
    const taskId = desk.createTask();

    desk.clock.advance(7 * DAY);

    const waiting = desk.detail(taskId);
    expect(waiting).toMatchObject({ status: 'routing', version: 1, updatedAt: T0 });
    expect(waiting.requests).toHaveLength(1);
    expect(waiting.requests[0]).toMatchObject({ status: 'pending', returnedAt: null, closedAt: null });
    expect(waiting.events).toHaveLength(2);

    // Nothing superseded it, so it is still the live request and its answer still counts.
    desk.engineSelects(taskId, ada);

    expect(desk.detail(taskId)).toMatchObject({ status: 'offered', version: 2 });
    expect(desk.messages(taskId).at(-1)).toBe(
      'Attempt 1 answered after 7d: selected Ada Finch. Offer sent.',
    );
  });

  it('applies answers for several tasks independently, in whatever order they arrive', () => {
    const ada = desk.addContributor('Ada Finch', ['corporate_finance']);
    const ben = desk.addContributor('Ben Ortiz', ['corporate_finance']);
    const first = desk.createTask({ title: 'First task' });
    const second = desk.createTask({ title: 'Second task' });
    const third = desk.createTask({ title: 'Third task' });

    desk.engineSelects(third, ada);
    desk.engineSelects(second, ben);
    // There is no capacity limit: the same contributor may be offered a second task.
    desk.engineSelects(first, ada);

    expect(desk.detail(first).currentAssignment).toMatchObject({ contributorName: 'Ada Finch' });
    expect(desk.detail(second).currentAssignment).toMatchObject({ contributorName: 'Ben Ortiz' });
    expect(desk.detail(third).currentAssignment).toMatchObject({ contributorName: 'Ada Finch' });
    for (const taskId of [first, second, third]) {
      expect(desk.detail(taskId)).toMatchObject({ status: 'offered', version: 2 });
    }
    expect(desk.engine.outstanding).toEqual([]);
  });

  it('records each candidate with the load they carried when the request was sent', () => {
    const ada = desk.addContributor('Ada Finch', ['corporate_finance']);
    desk.addContributor('Ben Ortiz', ['corporate_finance']);
    desk.engineSelects(desk.createTask(), ada);

    const taskId = desk.createTask();

    expect(desk.detail(taskId).requests[0]?.candidates).toEqual([
      { contributorId: ada, name: 'Ada Finch', activeLoad: 1 },
      { contributorId: expect.any(Number), name: 'Ben Ortiz', activeLoad: 0 },
    ]);
  });

  it('does not call the engine when nobody is eligible, and says who was left out', () => {
    const ada = desk.addContributor('Ada Finch', ['corporate_finance'], false);
    desk.addContributor('Dee Marsh', ['financial_engineering']);

    const taskId = desk.createTask({ expertise: 'corporate_finance' });

    expect(desk.detail(taskId)).toMatchObject({
      status: 'needs_attention',
      attentionReason: 'no_candidates',
      attentionDetail: 'No one left to route to: Ada Finch (unavailable)',
      version: 1,
      routingAttempts: 0,
      currentRequest: null,
    });
    expect(desk.engine.outstanding).toEqual([]);
    expect(desk.detail(taskId).events.at(-1)).toMatchObject({
      actor: 'system',
      type: 'routing.skipped_no_candidates',
      message:
        'Not sent to the routing engine: no one is eligible. Left out: Ada Finch (unavailable).',
      data: { excluded: [{ contributorId: ada, name: 'Ada Finch', reason: 'unavailable' }] },
    });
  });

  it('says so plainly when no contributor has the expertise at all', () => {
    desk.addContributor('Ada Finch', ['corporate_finance']);

    const taskId = desk.createTask({ expertise: 'financial_engineering' });

    expect(desk.detail(taskId)).toMatchObject({
      status: 'needs_attention',
      attentionReason: 'no_candidates',
      attentionDetail: 'No contributor has Financial engineering expertise',
    });
    expect(desk.messages(taskId).at(-1)).toBe(
      'Not sent to the routing engine: no contributor has Financial engineering expertise.',
    );
  });

  it('leaves unavailable contributors out of the request and names them in the event', () => {
    desk.addContributor('Ada Finch', ['corporate_finance']);
    const ben = desk.addContributor('Ben Ortiz', ['corporate_finance'], false);

    const taskId = desk.createTask();

    expect(desk.detail(taskId).requests[0]?.excluded).toEqual([
      { contributorId: ben, name: 'Ben Ortiz', reason: 'unavailable' },
    ]);
    expect(desk.messages(taskId).at(-1)).toBe(
      'Attempt 1 sent to the routing engine with 1 candidate: Ada Finch. Left out: Ben Ortiz (unavailable).',
    );
  });

  it('asks for a decision when the engine finds no match', () => {
    desk.addContributor('Ada Finch', ['corporate_finance']);
    desk.addContributor('Ben Ortiz', ['corporate_finance']);
    const taskId = desk.createTask();

    desk.clock.advance(6 * SECOND);
    desk.engine.answer(desk.pendingRequestId(taskId), { kind: 'no_match' });

    const task = desk.detail(taskId);
    expect(task).toMatchObject({
      status: 'needs_attention',
      attentionReason: 'no_match',
      attentionDetail: 'Attempt 1: the engine found no match among 2 candidates',
      version: 2,
    });
    expect(task.requests[0]).toMatchObject({
      status: 'applied',
      outcome: 'no_match',
      selectedContributorId: null,
    });
    expect(task.assignments).toEqual([]);
    expect(task.events.at(-1)).toMatchObject({
      actor: 'engine',
      type: 'routing.no_match',
      message: 'Attempt 1 answered after 0:06: no match among 2 candidates.',
    });
  });

  it('rejects a match for someone who was marked unavailable while the request was pending', () => {
    const ada = desk.addContributor('Ada Finch', ['corporate_finance']);
    desk.addContributor('Ben Ortiz', ['corporate_finance']);
    const taskId = desk.createTask();

    desk.service.setContributorAvailability(ada, false);
    // An availability change is not a change to the task.
    expect(desk.detail(taskId)).toMatchObject({ status: 'routing', version: 1 });

    desk.clock.advance(12 * SECOND);
    desk.engineSelects(taskId, ada);

    const task = desk.detail(taskId);
    expect(task).toMatchObject({
      status: 'needs_attention',
      attentionReason: 'stale_match',
      attentionDetail:
        'Attempt 1: the engine picked Ada Finch, who was marked unavailable while routing was pending',
      version: 2,
    });
    expect(task.requests[0]).toMatchObject({
      status: 'rejected_stale',
      outcome: 'match',
      selectedContributorName: 'Ada Finch',
      closedAt: T0 + 12 * SECOND,
    });
    expect(task.assignments).toEqual([]);
    expect(task.events.at(-1)).toMatchObject({
      actor: 'engine',
      type: 'routing.stale_match',
      message:
        'Attempt 1 answered after 0:12 and selected Ada Finch, who was marked unavailable while routing was pending. Not applied.',
    });
  });

  it('rejects a match for someone the engine was never offered as a candidate', () => {
    desk.addContributor('Ada Finch', ['corporate_finance']);
    const dee = desk.addContributor('Dee Marsh', ['financial_engineering']);
    const taskId = desk.createTask({ expertise: 'corporate_finance' });

    desk.engineSelects(taskId, dee);

    const task = desk.detail(taskId);
    expect(task).toMatchObject({
      status: 'needs_attention',
      attentionReason: 'stale_match',
      attentionDetail:
        'Attempt 1: the engine picked Dee Marsh, who was not among the candidates it was sent',
    });
    expect(task.requests[0]).toMatchObject({ status: 'rejected_stale' });
    expect(task.assignments).toEqual([]);
  });

  it('logs an answer it cannot apply and leaves the request pending instead of crashing', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    desk.addContributor('Ada Finch', ['corporate_finance']);
    const taskId = desk.createTask();
    const publishesBefore = desk.publishCount();

    // No contributor has this id, so the answer cannot even be recorded.
    expect(() => desk.engineSelects(taskId, 999)).not.toThrow();

    expect(logged).toHaveBeenCalledTimes(1);
    const task = desk.detail(taskId);
    expect(task).toMatchObject({ status: 'routing', version: 1 });
    expect(task.requests[0]).toMatchObject({ status: 'pending', returnedAt: null, outcome: null });
    expect(task.events).toHaveLength(2);
    expect(desk.publishCount()).toBe(publishesBefore);
  });

  it('hands a request to the engine only once the transaction that created it has committed', () => {
    desk.addContributor('Ada Finch', ['corporate_finance']);

    expect(() =>
      desk.db.tx(() => {
        desk.createTask();
        expect(desk.engine.outstanding).toEqual([]);
        throw new Error('the surrounding transaction fails');
      }),
    ).toThrow('the surrounding transaction fails');

    // Rolled back: no task, and the engine was never told about its request.
    expect(desk.db.tasks.list()).toEqual([]);
    expect(desk.engine.outstanding).toEqual([]);
    expect(desk.publishCount()).toBe(0);
  });

  it('notifies subscribers once per commit that wrote an event, and not otherwise', () => {
    const ada = desk.addContributor('Ada Finch', ['corporate_finance']);

    // Two events (created, routing started), one commit, one notification.
    const taskId = desk.createTask();
    expect(desk.publishCount()).toBe(1);

    // Refused: nothing committed.
    expect(() => desk.service.cancelTask(taskId, 99)).toThrow();
    expect(desk.publishCount()).toBe(1);

    // Committed, but nothing changed and no event was written.
    desk.service.setContributorAvailability(ada, true);
    expect(desk.publishCount()).toBe(1);

    desk.engineSelects(taskId, ada);
    expect(desk.publishCount()).toBe(2);
  });
});
