import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Id } from '../../shared/types';
import { ManualEngine } from '../engine/manual';
import { SECOND, createTestDesk } from '../testing/desk';
import type { TestDesk } from '../testing/desk';
import { assertInvariants } from '../testing/invariants';
import { createRoutingService } from './service';
import type { RoutingService } from './service';

describe('boot reconcile', () => {
  let desk: TestDesk;
  let ada: Id;
  let ben: Id;

  /**
   * A restart, as the database sees it: the same rows, but a new service and a new
   * engine. The old engine object stands for the process that died — whatever it was
   * holding will never be answered by the new one.
   */
  function restart(): { service: RoutingService; engine: ManualEngine } {
    const engine = new ManualEngine();
    const service = createRoutingService({
      db: desk.db,
      clock: desk.clock.now,
      engine,
      publish: () => {},
    });
    return { service, engine };
  }

  beforeEach(() => {
    desk = createTestDesk();
    ada = desk.addContributor('Ada Finch', ['corporate_finance']);
    ben = desk.addContributor('Ben Ortiz', ['corporate_finance']);
  });

  afterEach(() => {
    assertInvariants(desk.db);
  });

  it('marks an in-flight request lost and issues it again with the same scenario', () => {
    const taskId = desk.createTask({ scenario: 'slow_match' });
    const lostRequest = desk.pendingRequestId(taskId);

    desk.clock.advance(12 * SECOND);
    const afterRestart = restart();
    const summary = afterRestart.service.reconcileAfterRestart();

    expect(summary).toEqual({ reissued: 1, withoutCandidates: 0 });
    const task = desk.detail(taskId);
    expect(task).toMatchObject({ status: 'routing', version: 2, routingAttempts: 2 });
    expect(task.requests[0]).toMatchObject({
      attempt: 2,
      status: 'pending',
      trigger: 'restart_reissue',
      scenario: 'slow_match',
      startedAt: desk.clock.now(),
    });
    expect(task.requests[1]).toMatchObject({
      id: lostRequest,
      status: 'lost',
      closedReason: 'server_restart',
      closedAt: desk.clock.now(),
      returnedAt: null,
    });
    expect(task.events.slice(-2).map((event) => [event.actor, event.type, event.message])).toEqual([
      [
        'system',
        'routing.lost',
        'Attempt 1 was in flight when the server restarted and can never be answered. Marked lost after 0:12.',
      ],
      [
        'system',
        'routing.started',
        'Attempt 2 re-issued after a server restart, with 2 candidates: Ada Finch, Ben Ortiz.',
      ],
    ]);
    // The new engine holds the re-issued request, and only that.
    expect(afterRestart.engine.outstanding).toEqual([
      { requestId: desk.pendingRequestId(taskId), candidateIds: [ada, ben], scenario: 'slow_match' },
    ]);
  });

  it('ignores an answer that arrives for a lost request', () => {
    const taskId = desk.createTask();
    const lostRequest = desk.pendingRequestId(taskId);
    desk.clock.advance(12 * SECOND);
    restart().service.reconcileAfterRestart();

    desk.clock.advance(5 * SECOND);
    desk.engine.answer(lostRequest, { kind: 'match', contributorId: ada });

    const task = desk.detail(taskId);
    expect(task).toMatchObject({ status: 'routing', version: 2 });
    expect(task.currentRequest).toMatchObject({ attempt: 2 });
    expect(task.assignments).toEqual([]);
    expect(task.requests[1]).toMatchObject({ status: 'lost', outcome: 'match' });
    expect(task.events.at(-1)?.message).toBe(
      'Attempt 1 answered 0:05 after it was marked lost: suggested Ada Finch. Ignored — the task had already moved on.',
    );
    // Only a superseded request's late answer is put in front of the operator.
    expect(task.lateSuggestion).toBeNull();
  });

  it('applies the answer to the re-issued request as usual', () => {
    const taskId = desk.createTask();
    const afterRestart = restart();
    afterRestart.service.reconcileAfterRestart();

    afterRestart.engine.answer(desk.pendingRequestId(taskId), { kind: 'match', contributorId: ben });

    expect(desk.detail(taskId)).toMatchObject({ status: 'offered', version: 3 });
    expect(desk.detail(taskId).currentAssignment).toMatchObject({ contributorName: 'Ben Ortiz' });
  });

  it('leaves every task that was not routing exactly as it was', () => {
    const offered = desk.createTask({ title: 'Offered' });
    desk.engineSelects(offered, ada);
    const assigned = desk.createTask({ title: 'Assigned' });
    desk.engineSelects(assigned, ben);
    desk.accept(assigned);
    const needsAttention = desk.createTask({ title: 'Needs attention' });
    desk.engine.answer(desk.pendingRequestId(needsAttention), { kind: 'no_match' });
    const completed = desk.createTask({ title: 'Completed' });
    desk.engineSelects(completed, ada);
    desk.accept(completed);
    desk.service.completeTask(completed, desk.version(completed));
    const cancelled = desk.createTask({ title: 'Cancelled' });
    desk.service.cancelTask(cancelled, 1);
    const settledTasks = [offered, assigned, needsAttention, completed, cancelled];
    const before = settledTasks.map((taskId) => desk.detail(taskId));

    desk.clock.advance(30 * SECOND);
    const summary = restart().service.reconcileAfterRestart();

    expect(summary).toEqual({ reissued: 0, withoutCandidates: 0 });
    expect(settledTasks.map((taskId) => desk.detail(taskId))).toEqual(before);
  });

  it('re-issues every routing task, each on its own', () => {
    const first = desk.createTask({ title: 'First', scenario: 'never' });
    const second = desk.createTask({ title: 'Second', scenario: 'quick_match' });

    const afterRestart = restart();
    const summary = afterRestart.service.reconcileAfterRestart();

    expect(summary).toEqual({ reissued: 2, withoutCandidates: 0 });
    expect(desk.detail(first).currentRequest).toMatchObject({ attempt: 2, scenario: 'never' });
    expect(desk.detail(second).currentRequest).toMatchObject({ attempt: 2, scenario: 'quick_match' });
    expect(afterRestart.engine.outstanding).toHaveLength(2);
  });

  it('asks for a decision instead of re-issuing when nobody is left to route to', () => {
    const taskId = desk.createTask();
    desk.service.setContributorAvailability(ada, false);
    desk.service.setContributorAvailability(ben, false);

    const afterRestart = restart();
    const summary = afterRestart.service.reconcileAfterRestart();

    expect(summary).toEqual({ reissued: 0, withoutCandidates: 1 });
    const task = desk.detail(taskId);
    expect(task).toMatchObject({
      status: 'needs_attention',
      attentionReason: 'no_candidates',
      attentionDetail: 'No one left to route to: Ada Finch (unavailable), Ben Ortiz (unavailable)',
      version: 2,
    });
    expect(task.requests[0]).toMatchObject({ status: 'lost' });
    expect(afterRestart.engine.outstanding).toEqual([]);
  });

  it('heals a routing task that has no pending request by starting it again', () => {
    const taskId = desk.createTask({ scenario: 'never' });
    // Break the invariant on purpose, underneath the service: close the request without
    // moving the task. No transition can produce this; reconcile must still cope with it.
    desk.db.requests.closeIfPending(desk.pendingRequestId(taskId), {
      status: 'lost',
      closedAt: desk.clock.now(),
      closedReason: 'server_restart',
      answer: null,
    });

    const summary = restart().service.reconcileAfterRestart();

    expect(summary).toEqual({ reissued: 1, withoutCandidates: 0 });
    const task = desk.detail(taskId);
    expect(task).toMatchObject({ status: 'routing', version: 2 });
    // There was no pending request to inherit a scenario from, so it is the default.
    expect(task.currentRequest).toMatchObject({ attempt: 2, scenario: 'realistic' });
    expect(task.events.map((event) => event.type)).toEqual([
      'task.created',
      'routing.started',
      'routing.started',
    ]);
  });
});
