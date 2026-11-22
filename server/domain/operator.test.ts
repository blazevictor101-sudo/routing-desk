import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Id } from '../../shared/types';
import { MINUTE, SECOND, T0, createTestDesk } from '../testing/desk';
import type { TestDesk } from '../testing/desk';
import { assertInvariants } from '../testing/invariants';
import { DomainError } from './errors';

/** Asserts that a command is refused with the given code, and returns the error. */
function expectRefusal(command: () => void, code: DomainError['code']): DomainError {
  let thrown: unknown;
  try {
    command();
  } catch (error) {
    thrown = error;
  }
  if (!(thrown instanceof DomainError)) {
    throw new Error(`Expected a ${code} refusal, but got: ${String(thrown)}`);
  }
  expect(thrown.code).toBe(code);
  return thrown;
}

describe('operator intervention', () => {
  let desk: TestDesk;
  let ada: Id;
  let ben: Id;
  let cora: Id;
  let dee: Id;

  beforeEach(() => {
    desk = createTestDesk();
    ada = desk.addContributor('Ada Finch', ['corporate_finance']);
    ben = desk.addContributor('Ben Ortiz', ['corporate_finance']);
    cora = desk.addContributor('Cora Blake', ['corporate_finance']);
    dee = desk.addContributor('Dee Marsh', ['financial_engineering']);
  });

  afterEach(() => {
    assertInvariants(desk.db);
  });

  describe('offering by hand while routing is pending', () => {
    it('supersedes the pending request and offers the task to the chosen contributor', () => {
      const taskId = desk.createTask();
      const requestId = desk.pendingRequestId(taskId);

      desk.clock.advance(34 * SECOND);
      desk.service.offerTask(taskId, 1, ben);

      const task = desk.detail(taskId);
      expect(task).toMatchObject({ status: 'offered', version: 2, currentRequest: null });
      expect(task.currentAssignment).toMatchObject({
        contributorName: 'Ben Ortiz',
        status: 'offered',
        source: 'operator',
      });
      expect(task.requests[0]).toMatchObject({
        id: requestId,
        status: 'superseded',
        closedReason: 'manual_assignment',
        closedAt: T0 + 34 * SECOND,
        returnedAt: null,
      });
      expect(task.events.at(-1)).toMatchObject({
        actor: 'operator',
        type: 'task.offered_manually',
        assignmentId: desk.activeAssignmentId(taskId),
        message:
          'Operator offered the task to Ben Ortiz while attempt 1 was still pending (0:34; usual 0:05–0:20). Attempt 1 left outstanding.',
        data: { contributorId: ben, supersededRequestId: requestId, pendingMs: 34 * SECOND },
      });
    });

    it('records the late answer and changes nothing else', () => {
      const taskId = desk.createTask();
      const requestId = desk.pendingRequestId(taskId);
      desk.clock.advance(34 * SECOND);
      desk.service.offerTask(taskId, 1, ben);
      const publishesBefore = desk.publishCount();

      desk.clock.advance(9 * SECOND);
      desk.engine.answer(requestId, { kind: 'match', contributorId: ada });

      const task = desk.detail(taskId);
      // The task has not moved: same status, same version, same assignee, same updatedAt.
      expect(task).toMatchObject({ status: 'offered', version: 2, updatedAt: T0 + 34 * SECOND });
      expect(task.currentAssignment).toMatchObject({ contributorName: 'Ben Ortiz' });
      expect(task.assignments).toHaveLength(1);
      // The request keeps its superseded status and gains the answer.
      expect(task.requests[0]).toMatchObject({
        status: 'superseded',
        closedAt: T0 + 34 * SECOND,
        returnedAt: T0 + 43 * SECOND,
        outcome: 'match',
        selectedContributorName: 'Ada Finch',
      });
      expect(task.events.at(-1)).toMatchObject({
        actor: 'engine',
        type: 'routing.late_result',
        requestId,
        message:
          'Attempt 1 answered 0:09 after it was superseded: suggested Ada Finch. Ignored — the task had already moved on.',
      });
      // The feed still learns about it, so the suggestion reaches the operator.
      expect(desk.publishCount()).toBe(publishesBefore + 1);
    });

    it('writes a late answer down once and never overwrites it', () => {
      const taskId = desk.createTask();
      const requestId = desk.pendingRequestId(taskId);
      desk.service.offerTask(taskId, 1, ben);

      desk.clock.advance(9 * SECOND);
      desk.service.applyEngineResult(requestId, { kind: 'match', contributorId: ada });
      desk.clock.advance(11 * SECOND);
      desk.service.applyEngineResult(requestId, { kind: 'no_match' });

      const task = desk.detail(taskId);
      expect(task.requests[0]).toMatchObject({
        status: 'superseded',
        returnedAt: T0 + 9 * SECOND,
        outcome: 'match',
        selectedContributorName: 'Ada Finch',
      });
      expect(task).toMatchObject({ status: 'offered', version: 2 });
      expect(task.events.at(-1)?.message).toBe(
        'Attempt 1 answered 0:20 after it was superseded: no match. Ignored — the task had already moved on.',
      );
    });

    it('ignores a second answer for a request that was already applied', () => {
      const taskId = desk.createTask();
      const requestId = desk.pendingRequestId(taskId);
      desk.engineSelects(taskId, ada);

      desk.clock.advance(5 * SECOND);
      desk.service.applyEngineResult(requestId, { kind: 'match', contributorId: ben });

      const task = desk.detail(taskId);
      expect(task).toMatchObject({ status: 'offered', version: 2 });
      expect(task.currentAssignment).toMatchObject({ contributorName: 'Ada Finch' });
      expect(task.requests[0]).toMatchObject({
        status: 'applied',
        selectedContributorName: 'Ada Finch',
      });
      expect(task.events.at(-1)?.message).toBe(
        'Attempt 1 answered 0:05 after it had already answered: suggested Ben Ortiz. Ignored — the task had already moved on.',
      );
    });
  });

  describe('re-routing', () => {
    it('supersedes the pending request and ignores its answer when it finally arrives', () => {
      const taskId = desk.createTask();
      const firstRequest = desk.pendingRequestId(taskId);

      desk.clock.advance(42 * SECOND);
      desk.service.rerouteTask(taskId, 1, 'quick_match');

      const rerouted = desk.detail(taskId);
      expect(rerouted).toMatchObject({ status: 'routing', version: 2, routingAttempts: 2 });
      expect(rerouted.currentRequest).toMatchObject({ attempt: 2, scenario: 'quick_match' });
      expect(rerouted.requests.map((request) => [request.attempt, request.status, request.trigger]))
        .toEqual([
          [2, 'pending', 'reroute'],
          [1, 'superseded', 'submit'],
        ]);
      expect(rerouted.requests[1]).toMatchObject({ closedReason: 'rerouted' });
      expect(desk.messages(taskId).slice(-2)).toEqual([
        'Retried by operator after 0:42 with no answer (usual 0:05–0:20). Attempt 1 left outstanding.',
        'Attempt 2 sent to the routing engine with 3 candidates: Ada Finch, Ben Ortiz, Cora Blake.',
      ]);

      desk.clock.advance(3 * SECOND);
      desk.engine.answer(firstRequest, { kind: 'match', contributorId: ada });

      const afterLateAnswer = desk.detail(taskId);
      expect(afterLateAnswer).toMatchObject({ status: 'routing', version: 2 });
      expect(afterLateAnswer.currentRequest).toMatchObject({ attempt: 2 });
      expect(afterLateAnswer.assignments).toEqual([]);
      expect(afterLateAnswer.events.at(-1)).toMatchObject({ type: 'routing.late_result' });

      // The live request is unaffected and still applies.
      desk.engineSelects(taskId, ben);
      expect(desk.detail(taskId).currentAssignment).toMatchObject({ contributorName: 'Ben Ortiz' });
    });

    it('never proposes anyone who has already held the task, and says why they were left out', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);
      desk.service.respondToAssignment(desk.activeAssignmentId(taskId), 'decline', 'Too busy');

      desk.service.rerouteTask(taskId, desk.version(taskId), 'realistic');

      expect(desk.detail(taskId).requests[0]).toMatchObject({
        attempt: 2,
        candidates: [
          { contributorId: ben, name: 'Ben Ortiz', activeLoad: 0 },
          { contributorId: cora, name: 'Cora Blake', activeLoad: 0 },
        ],
        excluded: [{ contributorId: ada, name: 'Ada Finch', reason: 'previously_declined' }],
      });
      expect(desk.messages(taskId).slice(-2)).toEqual([
        'Operator sent the task back to routing.',
        'Attempt 2 sent to the routing engine with 2 candidates: Ben Ortiz, Cora Blake. Left out: Ada Finch (declined earlier).',
      ]);

      // Withdrawing an open offer excludes that contributor too, or the engine would
      // usually just pick the same person again.
      desk.engineSelects(taskId, ben);
      const offerToBen = desk.activeAssignmentId(taskId);
      desk.clock.advance(5 * MINUTE);
      desk.service.rerouteTask(taskId, desk.version(taskId), 'realistic');

      const task = desk.detail(taskId);
      expect(task.assignments.find((assignment) => assignment.id === offerToBen)).toMatchObject({
        status: 'withdrawn',
        endedAt: desk.clock.now(),
      });
      expect(task.requests[0]).toMatchObject({
        attempt: 3,
        candidates: [{ contributorId: cora, name: 'Cora Blake', activeLoad: 0 }],
        excluded: [
          { contributorId: ada, name: 'Ada Finch', reason: 'previously_declined' },
          { contributorId: ben, name: 'Ben Ortiz', reason: 'previously_withdrawn' },
        ],
      });
      expect(desk.messages(taskId).slice(-2)).toEqual([
        'Operator withdrew the offer to Ben Ortiz and sent the task back to routing.',
        'Attempt 3 sent to the routing engine with 1 candidate: Cora Blake. Left out: Ada Finch (declined earlier), Ben Ortiz (taken back by an operator earlier).',
      ]);
    });

    it('takes an accepted task back when someone else is eligible', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);
      desk.accept(taskId);

      desk.service.rerouteTask(taskId, 3, 'realistic');

      const task = desk.detail(taskId);
      expect(task).toMatchObject({ status: 'routing', version: 4, currentAssignment: null });
      expect(task.assignments[0]).toMatchObject({ status: 'withdrawn' });
      expect(desk.messages(taskId).at(-2)).toBe(
        'Operator took the task back from Ada Finch and sent it back to routing.',
      );
    });

    it('is refused, changing nothing, when it would strand an active assignment', () => {
      desk.service.setContributorAvailability(ben, false);
      desk.service.setContributorAvailability(cora, false);
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);

      // While the offer is open…
      const openOffer = desk.detail(taskId);
      const refusedWhileOffered = expectRefusal(
        () => desk.service.rerouteTask(taskId, 2, 'realistic'),
        'invalid_state',
      );
      expect(refusedWhileOffered.message).toBe(
        'No one else is eligible for T-1, so re-routing would only take it away from Ada Finch. Offer it to someone by hand instead.',
      );
      expect(refusedWhileOffered.taskId).toBe(taskId);
      expect(desk.detail(taskId)).toEqual(openOffer);

      // …and after it has been accepted.
      desk.accept(taskId);
      const accepted = desk.detail(taskId);
      const publishesBefore = desk.publishCount();
      expectRefusal(() => desk.service.rerouteTask(taskId, 3, 'realistic'), 'invalid_state');

      expect(desk.detail(taskId)).toEqual(accepted);
      expect(desk.detail(taskId).currentAssignment).toMatchObject({
        contributorName: 'Ada Finch',
        status: 'accepted',
      });
      expect(desk.publishCount()).toBe(publishesBefore);
    });

    it('goes to needs attention when the task holds nothing and nobody is eligible', () => {
      desk.service.setContributorAvailability(ben, false);
      desk.service.setContributorAvailability(cora, false);
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);
      desk.service.respondToAssignment(desk.activeAssignmentId(taskId), 'decline', null);

      desk.service.rerouteTask(taskId, 3, 'realistic');

      expect(desk.detail(taskId)).toMatchObject({
        status: 'needs_attention',
        attentionReason: 'no_candidates',
        attentionDetail:
          'No one left to route to: Ada Finch (declined earlier), Ben Ortiz (unavailable), Cora Blake (unavailable)',
        version: 4,
        // No request was issued: the engine was not asked.
        routingAttempts: 1,
      });
    });

    it('goes to needs attention when a pending request is retried after its candidates became unavailable', () => {
      const taskId = desk.createTask();
      for (const contributorId of [ada, ben, cora]) {
        desk.service.setContributorAvailability(contributorId, false);
      }

      desk.service.rerouteTask(taskId, 1, 'realistic');

      const task = desk.detail(taskId);
      expect(task).toMatchObject({ status: 'needs_attention', attentionReason: 'no_candidates' });
      expect(task.requests[0]).toMatchObject({ status: 'superseded', closedReason: 'rerouted' });
    });
  });

  describe('recovering after a decline or a failure', () => {
    it('asks for a decision when the offer is declined, and recovers by re-routing', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);

      desk.clock.advance(6 * MINUTE);
      desk.service.respondToAssignment(desk.activeAssignmentId(taskId), 'decline', 'Too busy');

      const declined = desk.detail(taskId);
      expect(declined).toMatchObject({
        status: 'needs_attention',
        attentionReason: 'declined',
        attentionDetail: 'Declined by Ada Finch — "Too busy"',
        version: 3,
        currentAssignment: null,
      });
      expect(declined.assignments[0]).toMatchObject({
        status: 'declined',
        reason: 'Too busy',
        respondedAt: desk.clock.now(),
        endedAt: desk.clock.now(),
      });
      expect(declined.events.at(-1)).toMatchObject({
        actor: 'contributor',
        type: 'assignment.declined',
        message: 'Ada Finch declined after 6:00: "Too busy".',
      });

      desk.service.rerouteTask(taskId, 3, 'realistic');
      desk.engineSelects(taskId, ben);
      desk.accept(taskId);

      expect(desk.detail(taskId)).toMatchObject({
        status: 'assigned',
        attentionReason: null,
        attentionDetail: null,
      });
    });

    it('asks for a decision when an accepted assignment fails, and recovers by a manual offer', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);
      desk.accept(taskId);

      desk.service.respondToAssignment(desk.activeAssignmentId(taskId), 'fail', 'Laptop stolen');

      const failed = desk.detail(taskId);
      expect(failed).toMatchObject({
        status: 'needs_attention',
        attentionReason: 'assignment_failed',
        attentionDetail: 'Assignment to Ada Finch failed — "Laptop stolen"',
        version: 4,
      });
      expect(failed.assignments[0]).toMatchObject({ status: 'failed', reason: 'Laptop stolen' });
      expect(failed.events.at(-1)).toMatchObject({
        actor: 'system',
        type: 'assignment.failed',
        message: 'Assignment to Ada Finch failed before work began: "Laptop stolen".',
      });

      desk.service.offerTask(taskId, 4, ben);

      expect(desk.detail(taskId)).toMatchObject({ status: 'offered', attentionReason: null });
      expect(desk.messages(taskId).at(-1)).toBe('Operator offered the task to Ben Ortiz.');

      desk.accept(taskId);
      expect(desk.detail(taskId).currentAssignment).toMatchObject({
        contributorName: 'Ben Ortiz',
        status: 'accepted',
      });
    });

    it('words a failure differently when the offer had not been accepted yet', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);

      desk.clock.advance(2 * MINUTE);
      desk.service.respondToAssignment(desk.activeAssignmentId(taskId), 'fail', 'Notification bounced');

      expect(desk.detail(taskId)).toMatchObject({
        attentionReason: 'assignment_failed',
        attentionDetail: 'Offer to Ada Finch failed — "Notification bounced"',
      });
      expect(desk.messages(taskId).at(-1)).toBe(
        'Offer to Ada Finch failed after 2:00: "Notification bounced".',
      );
    });

    it('says when no reason was given', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);

      desk.clock.advance(30 * SECOND);
      desk.service.respondToAssignment(desk.activeAssignmentId(taskId), 'decline', null);

      expect(desk.detail(taskId).attentionDetail).toBe('Declined by Ada Finch — no reason given');
      expect(desk.messages(taskId).at(-1)).toBe('Ada Finch declined after 0:30 (no reason given).');
    });
  });

  describe('manual offers', () => {
    it('may go to someone who declined or is outside the expertise, and records that it did', () => {
      const taskId = desk.createTask({ expertise: 'corporate_finance' });
      desk.engineSelects(taskId, ada);
      desk.service.respondToAssignment(desk.activeAssignmentId(taskId), 'decline', 'Too busy');

      desk.service.offerTask(taskId, desk.version(taskId), ada);

      expect(desk.detail(taskId).events.at(-1)).toMatchObject({
        message: 'Operator offered the task to Ada Finch. Ada Finch declined this task earlier.',
        data: { contributorId: ada, expertiseOverride: false, declinedEarlier: true },
      });

      desk.service.offerTask(taskId, desk.version(taskId), dee);

      const task = desk.detail(taskId);
      expect(task.events.at(-1)).toMatchObject({
        message:
          "Operator withdrew the offer to Ada Finch and offered the task to Dee Marsh. Dee Marsh is outside this task's expertise (operator override).",
        data: { contributorId: dee, expertiseOverride: true, declinedEarlier: false },
      });
      expect(task.assignments.map((assignment) => [
        assignment.contributorName,
        assignment.status,
        assignment.expertiseOverride,
      ])).toEqual([
        ['Dee Marsh', 'offered', true],
        ['Ada Finch', 'withdrawn', false],
        ['Ada Finch', 'declined', false],
      ]);
    });

    it('still need the contributor to accept before the task is assigned', () => {
      const taskId = desk.createTask();

      desk.service.offerTask(taskId, 1, ben);
      expect(desk.detail(taskId).status).toBe('offered');

      desk.accept(taskId);
      expect(desk.detail(taskId).status).toBe('assigned');
    });

    it('can take an accepted task from one contributor and offer it to another', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);
      desk.accept(taskId);

      desk.service.offerTask(taskId, 3, ben);

      const task = desk.detail(taskId);
      expect(task).toMatchObject({ status: 'offered', version: 4 });
      expect(task.currentAssignment).toMatchObject({ contributorName: 'Ben Ortiz' });
      expect(desk.messages(taskId).at(-1)).toBe(
        'Operator took the task back from Ada Finch and offered it to Ben Ortiz.',
      );
    });

    it('are refused for someone unavailable, unknown, or already holding the task', () => {
      desk.service.setContributorAvailability(cora, false);
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);
      const before = desk.detail(taskId);

      expect(expectRefusal(() => desk.service.offerTask(taskId, 2, cora), 'invalid_state').message)
        .toBe('Cora Blake is marked unavailable and cannot be offered new work.');
      expect(expectRefusal(() => desk.service.offerTask(taskId, 2, 999), 'invalid_state').message)
        .toBe('There is no contributor 999 to offer T-1 to.');
      expect(expectRefusal(() => desk.service.offerTask(taskId, 2, ada), 'invalid_state').message)
        .toBe('Ada Finch already holds T-1.');

      expect(desk.detail(taskId)).toEqual(before);
    });
  });

  describe('cancelling', () => {
    it('supersedes a pending request, whose later answer is ignored', () => {
      const taskId = desk.createTask();
      const requestId = desk.pendingRequestId(taskId);

      desk.service.cancelTask(taskId, 1);

      const cancelled = desk.detail(taskId);
      expect(cancelled).toMatchObject({ status: 'cancelled', version: 2, currentRequest: null });
      expect(cancelled.requests[0]).toMatchObject({ status: 'superseded', closedReason: 'cancelled' });
      expect(desk.messages(taskId).at(-1)).toBe('Cancelled by operator. Attempt 1 left outstanding.');

      desk.engine.answer(requestId, { kind: 'match', contributorId: ada });

      expect(desk.detail(taskId)).toMatchObject({ status: 'cancelled', version: 2 });
      expect(desk.detail(taskId).assignments).toEqual([]);
    });

    it('withdraws an open offer', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);

      desk.service.cancelTask(taskId, 2);

      expect(desk.detail(taskId).assignments[0]).toMatchObject({ status: 'withdrawn' });
      expect(desk.messages(taskId).at(-1)).toBe('Cancelled by operator. Offer to Ada Finch withdrawn.');
    });

    it('withdraws an accepted assignment', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);
      desk.accept(taskId);

      desk.service.cancelTask(taskId, 3);

      expect(desk.detail(taskId)).toMatchObject({ status: 'cancelled', currentAssignment: null });
      expect(desk.messages(taskId).at(-1)).toBe(
        "Cancelled by operator. Ada Finch's assignment withdrawn.",
      );
    });

    it('clears the attention reason of a task that was waiting for a decision', () => {
      const taskId = desk.createTask();
      desk.engine.answer(desk.pendingRequestId(taskId), { kind: 'no_match' });

      desk.service.cancelTask(taskId, 2);

      expect(desk.detail(taskId)).toMatchObject({
        status: 'cancelled',
        attentionReason: null,
        attentionDetail: null,
      });
      expect(desk.messages(taskId).at(-1)).toBe('Cancelled by operator.');
    });
  });

  describe('refusals', () => {
    it('rejects a command made against a version the task has moved on from', () => {
      const taskId = desk.createTask();
      // The operator opens the picker at version 1; the engine answers before they submit.
      desk.engineSelects(taskId, ada);
      const before = desk.detail(taskId);

      const conflict = expectRefusal(() => desk.service.offerTask(taskId, 1, ben), 'version_conflict');

      expect(conflict.taskId).toBe(taskId);
      expect(conflict.message).toBe(
        'T-1 changed while you were deciding (you saw version 1; it is now version 2). Your action was not applied.',
      );
      expectRefusal(() => desk.service.rerouteTask(taskId, 1, 'realistic'), 'version_conflict');
      expectRefusal(() => desk.service.cancelTask(taskId, 1), 'version_conflict');
      expectRefusal(() => desk.service.completeTask(taskId, 1), 'version_conflict');
      expect(desk.detail(taskId)).toEqual(before);
    });

    it('only completes a task that someone has accepted', () => {
      const taskId = desk.createTask();
      expect(expectRefusal(() => desk.service.completeTask(taskId, 1), 'invalid_state').message).toBe(
        'T-1 cannot be marked completed: it is still being routed.',
      );

      desk.engineSelects(taskId, ada);
      expect(expectRefusal(() => desk.service.completeTask(taskId, 2), 'invalid_state').message).toBe(
        'T-1 cannot be marked completed: it is on offer and not yet accepted.',
      );

      desk.service.respondToAssignment(desk.activeAssignmentId(taskId), 'decline', null);
      expect(expectRefusal(() => desk.service.completeTask(taskId, 3), 'invalid_state').message).toBe(
        'T-1 cannot be marked completed: it is waiting for an operator decision.',
      );
    });

    it('rejects every command on a completed task', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);
      const assignmentId = desk.activeAssignmentId(taskId);
      desk.accept(taskId);
      desk.service.completeTask(taskId, 3);
      const before = desk.detail(taskId);

      expect(expectRefusal(() => desk.service.rerouteTask(taskId, 4, 'realistic'), 'invalid_state').message)
        .toBe('T-1 cannot be re-routed: it is already completed.');
      expectRefusal(() => desk.service.offerTask(taskId, 4, ben), 'invalid_state');
      expectRefusal(() => desk.service.cancelTask(taskId, 4), 'invalid_state');
      expectRefusal(() => desk.service.completeTask(taskId, 4), 'invalid_state');
      for (const response of ['accept', 'decline', 'fail'] as const) {
        expectRefusal(
          () => desk.service.respondToAssignment(assignmentId, response, null),
          'invalid_state',
        );
      }

      expect(desk.detail(taskId)).toEqual(before);
    });

    it('rejects every command on a cancelled task', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);
      const assignmentId = desk.activeAssignmentId(taskId);
      desk.service.cancelTask(taskId, 2);
      const before = desk.detail(taskId);

      expect(expectRefusal(() => desk.service.cancelTask(taskId, 3), 'invalid_state').message).toBe(
        'T-1 cannot be cancelled: it is already cancelled.',
      );
      expectRefusal(() => desk.service.rerouteTask(taskId, 3, 'realistic'), 'invalid_state');
      expectRefusal(() => desk.service.offerTask(taskId, 3, ben), 'invalid_state');
      expectRefusal(() => desk.service.completeTask(taskId, 3), 'invalid_state');
      expect(
        expectRefusal(
          () => desk.service.respondToAssignment(assignmentId, 'accept', null),
          'invalid_state',
        ).message,
      ).toBe('This offer cannot be accepted: it is already withdrawn.');

      expect(desk.detail(taskId)).toEqual(before);
    });

    it('will not accept or decline an offer twice, but an accepted assignment can still fail', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);
      const assignmentId = desk.activeAssignmentId(taskId);
      desk.accept(taskId);

      expectRefusal(() => desk.service.respondToAssignment(assignmentId, 'accept', null), 'invalid_state');
      expectRefusal(() => desk.service.respondToAssignment(assignmentId, 'decline', null), 'invalid_state');
      expect(desk.detail(taskId).status).toBe('assigned');

      desk.service.respondToAssignment(assignmentId, 'fail', null);
      expect(desk.detail(taskId).status).toBe('needs_attention');
      expectRefusal(() => desk.service.respondToAssignment(assignmentId, 'fail', null), 'invalid_state');
    });

    it('reports tasks, assignments and contributors that do not exist as not found', () => {
      expectRefusal(() => desk.service.rerouteTask(404, 1, 'realistic'), 'not_found');
      expectRefusal(() => desk.service.offerTask(404, 1, ada), 'not_found');
      expectRefusal(() => desk.service.cancelTask(404, 1), 'not_found');
      expectRefusal(() => desk.service.completeTask(404, 1), 'not_found');
      expectRefusal(() => desk.service.respondToAssignment(404, 'accept', null), 'not_found');
      expectRefusal(() => desk.service.setContributorAvailability(404, false), 'not_found');
    });
  });

  describe('contributor availability', () => {
    it('is recorded as an event with no task, and leaves existing assignments alone', () => {
      const first = desk.createTask({ title: 'First task' });
      const second = desk.createTask({ title: 'Second task' });
      desk.engineSelects(first, ada);
      desk.accept(first);
      desk.engineSelects(second, ada);
      const versionsBefore = [desk.version(first), desk.version(second)];

      desk.clock.advance(MINUTE);
      desk.service.setContributorAvailability(ada, false);

      expect(desk.readModels.getStateSnapshot().recentEvents[0]).toMatchObject({
        taskId: null,
        taskTitle: null,
        actor: 'operator',
        type: 'contributor.availability_changed',
        message: 'Ada Finch marked unavailable. Their 2 active assignments are not affected.',
        data: { contributorId: ada, available: false, activeLoad: 2 },
      });
      expect([desk.version(first), desk.version(second)]).toEqual(versionsBefore);
      expect(desk.detail(first).currentAssignment).toMatchObject({
        status: 'accepted',
        contributorAvailable: false,
      });
      expect(desk.detail(second).currentAssignment).toMatchObject({
        status: 'offered',
        contributorAvailable: false,
      });
    });

    it('words the event for one assignment, for none, and for becoming available again', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);
      const latestMessage = (): string | undefined =>
        desk.readModels.getStateSnapshot().recentEvents[0]?.message;

      desk.clock.advance(SECOND);
      desk.service.setContributorAvailability(ada, false);
      expect(latestMessage()).toBe(
        'Ada Finch marked unavailable. Their 1 active assignment is not affected.',
      );

      desk.clock.advance(SECOND);
      desk.service.setContributorAvailability(ben, false);
      expect(latestMessage()).toBe('Ben Ortiz marked unavailable.');

      desk.clock.advance(SECOND);
      desk.service.setContributorAvailability(ben, true);
      expect(latestMessage()).toBe('Ben Ortiz marked available.');
    });

    it('writes nothing when the contributor is already in the requested state', () => {
      const eventsBefore = desk.readModels.getStateSnapshot().recentEvents.length;

      desk.service.setContributorAvailability(ada, true);

      expect(desk.readModels.getStateSnapshot().recentEvents).toHaveLength(eventsBefore);
    });
  });

  describe('contributor expertise', () => {
    const latestEvent = () => desk.readModels.getStateSnapshot().recentEvents[0];

    it('is edited, stored in the vocabulary’s order and recorded as an event with no task', () => {
      desk.service.updateContributor(ada, { expertise: ['banking', 'corporate_finance'] });

      expect(desk.readModels.getContributor(ada)?.expertise).toEqual(['corporate_finance', 'banking']);
      expect(latestEvent()).toMatchObject({
        taskId: null,
        actor: 'operator',
        type: 'contributor.expertise_changed',
        message: "Ada Finch's expertise changed: added Banking. Existing assignments are not affected.",
        data: { contributorId: ada, added: ['banking'], removed: [] },
      });
    });

    it('says what was added and what was removed', () => {
      desk.service.updateContributor(ada, { expertise: ['banking', 'financial_planning'] });

      expect(latestEvent()).toMatchObject({
        message:
          "Ada Finch's expertise changed: added Financial planning, Banking; removed Corporate finance. Existing assignments are not affected.",
        data: {
          contributorId: ada,
          added: ['financial_planning', 'banking'],
          removed: ['corporate_finance'],
        },
      });
    });

    it('records nothing when the edit changes nothing', () => {
      desk.service.updateContributor(ada, { expertise: ['banking', 'corporate_finance'] });
      const eventsBefore = desk.readModels.getStateSnapshot().recentEvents.length;

      desk.service.updateContributor(ada, { expertise: ['corporate_finance', 'banking'] });
      desk.service.updateContributor(ada, { available: true, expertise: ['banking', 'corporate_finance'] });

      expect(desk.readModels.getStateSnapshot().recentEvents).toHaveLength(eventsBefore);
    });

    it('changes availability and expertise together in one commit', () => {
      const publishedBefore = desk.publishCount();

      desk.service.updateContributor(ada, { available: false, expertise: ['banking'] });

      expect(desk.readModels.getContributor(ada)).toMatchObject({
        available: false,
        expertise: ['banking'],
      });
      expect(desk.publishCount()).toBe(publishedBefore + 1);
    });

    it('refuses to leave a contributor with no area, and an unknown contributor', () => {
      const refusal = expectRefusal(
        () => desk.service.updateContributor(ada, { expertise: [] }),
        'validation',
      );
      expect(refusal.message).toBe('Ada Finch must keep at least one area of expertise.');
      expect(desk.readModels.getContributor(ada)?.expertise).toEqual(['corporate_finance']);
      expectRefusal(() => desk.service.updateContributor(404, { expertise: ['banking'] }), 'not_found');
    });

    it('gates new offers only: an assignment already made is untouched and no version moves', () => {
      const held = desk.createTask({ title: 'Held' });
      desk.engineSelects(held, ada);
      desk.accept(held);
      const versionBefore = desk.version(held);

      desk.service.updateContributor(ada, { expertise: ['banking'] });

      expect(desk.detail(held)).toMatchObject({
        status: 'assigned',
        version: versionBefore,
        currentAssignment: { contributorName: 'Ada Finch', status: 'accepted' },
      });
      // A new task in the area she lost is not sent to her; one in the area she gained is.
      const next = desk.createTask({ title: 'Next' });
      expect(desk.detail(next).requests[0]?.candidates.map((c) => c.name)).toEqual([
        'Ben Ortiz',
        'Cora Blake',
      ]);
      const banking = desk.createTask({ title: 'Banking', expertise: 'banking' });
      expect(desk.detail(banking).requests[0]?.candidates.map((c) => c.name)).toEqual(['Ada Finch']);
      expect(desk.detail(next).assignCandidates.find((c) => c.contributorId === ada)).toMatchObject({
        matchesExpertise: false,
        expertise: ['banking'],
      });
    });

    it('rejects as stale an answer that picks someone who lost the area while routing was pending', () => {
      const taskId = desk.createTask();
      desk.clock.advance(5 * SECOND);
      desk.service.updateContributor(ada, { expertise: ['banking'] });
      expect(desk.detail(taskId)).toMatchObject({ status: 'routing', version: 1 });

      desk.clock.advance(5 * SECOND);
      desk.engineSelects(taskId, ada);

      const task = desk.detail(taskId);
      expect(task).toMatchObject({
        status: 'needs_attention',
        attentionReason: 'stale_match',
        attentionDetail:
          'Attempt 1: the engine picked Ada Finch, whose Corporate finance expertise was removed while routing was pending',
        currentAssignment: null,
      });
      expect(task.requests[0]).toMatchObject({ status: 'rejected_stale', outcome: 'match' });
      expect(task.events.at(-1)).toMatchObject({
        type: 'routing.stale_match',
        message:
          'Attempt 1 answered after 0:10 and selected Ada Finch, whose Corporate finance expertise was removed while routing was pending. Not applied.',
        data: { contributorId: ada, problem: 'lacks_expertise' },
      });
    });

    it('applies an answer that picks someone who lost the area and got it back', () => {
      const taskId = desk.createTask();
      desk.service.updateContributor(ada, { expertise: ['banking'] });
      desk.service.updateContributor(ada, { expertise: ['corporate_finance'] });

      desk.engineSelects(taskId, ada);

      expect(desk.detail(taskId)).toMatchObject({ status: 'offered' });
    });

    it('does not rewrite history: an offer that matched stays a match after the area is removed', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);
      expect(desk.detail(taskId).assignments[0]).toMatchObject({ expertiseOverride: false });

      desk.service.updateContributor(ada, { expertise: ['banking'] });

      expect(desk.detail(taskId).assignments[0]).toMatchObject({
        contributorName: 'Ada Finch',
        expertiseOverride: false,
      });
    });

    it('does not rewrite history: an operator override stays one after the area is added', () => {
      const taskId = desk.createTask();
      desk.service.offerTask(taskId, 1, dee);
      expect(desk.detail(taskId).assignments[0]).toMatchObject({ expertiseOverride: true });

      desk.service.updateContributor(dee, { expertise: ['financial_engineering', 'corporate_finance'] });

      expect(desk.detail(taskId).assignments[0]).toMatchObject({
        contributorName: 'Dee Marsh',
        source: 'operator',
        expertiseOverride: true,
      });
    });
  });
});
