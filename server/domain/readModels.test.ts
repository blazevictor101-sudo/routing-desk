import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Id } from '../../shared/types';
import { APP_CONFIG } from '../config';
import { MINUTE, SECOND, T0, createTestDesk } from '../testing/desk';
import type { TestDesk } from '../testing/desk';
import { assertInvariants } from '../testing/invariants';

describe('read models', () => {
  let desk: TestDesk;
  let ada: Id;
  let ben: Id;
  let cora: Id;

  beforeEach(() => {
    desk = createTestDesk();
    ada = desk.addContributor('Ada Finch', ['corporate_finance']);
    ben = desk.addContributor('Ben Ortiz', ['corporate_finance', 'financial_engineering']);
    cora = desk.addContributor('Cora Blake', ['corporate_finance']);
  });

  afterEach(() => {
    assertInvariants(desk.db);
  });

  describe('state snapshot', () => {
    it('carries the server clock and the timing configuration', () => {
      desk.clock.advance(5 * SECOND);

      const snapshot = desk.readModels.getStateSnapshot();

      expect(snapshot.serverNow).toBe(T0 + 5 * SECOND);
      expect(snapshot.config).toEqual({
        overdueAfterMs: 20_000,
        offerQuietAfterMs: 120_000,
        engine: { usualMinMs: 5_000, usualMaxMs: 20_000, hangRate: 0.2 },
      });
      expect(snapshot.config).toEqual(APP_CONFIG);
    });

    it('gives each task its current request or its current assignment, never a stored pointer', () => {
      const routing = desk.createTask({ title: 'Routing' });
      const offered = desk.createTask({ title: 'Offered' });
      desk.engineSelects(offered, ada);
      const cancelled = desk.createTask({ title: 'Cancelled' });
      desk.service.cancelTask(cancelled, 1);

      const tasks = desk.readModels.getStateSnapshot().tasks;

      expect(tasks.map((task) => [task.id, task.title, task.status])).toEqual([
        [routing, 'Routing', 'routing'],
        [offered, 'Offered', 'offered'],
        [cancelled, 'Cancelled', 'cancelled'],
      ]);
      expect(tasks[0]).toMatchObject({
        currentRequest: { attempt: 1, candidateCount: 3, scenario: 'realistic', startedAt: T0 },
        currentAssignment: null,
      });
      expect(tasks[1]).toMatchObject({
        currentRequest: null,
        currentAssignment: {
          contributorId: ada,
          contributorName: 'Ada Finch',
          contributorAvailable: true,
          status: 'offered',
          source: 'engine',
          respondedAt: null,
        },
      });
      expect(tasks[2]).toMatchObject({ currentRequest: null, currentAssignment: null });
    });

    it('lists contributors with the tasks they hold', () => {
      const first = desk.createTask({ title: 'First' });
      desk.engineSelects(first, ada);
      desk.accept(first);
      const second = desk.createTask({ title: 'Second' });
      desk.engineSelects(second, ada);
      // A task Ada no longer holds must not count towards her load.
      const third = desk.createTask({ title: 'Third' });
      desk.engineSelects(third, ada);
      desk.service.respondToAssignment(desk.activeAssignmentId(third), 'decline', null);
      desk.service.setContributorAvailability(cora, false);

      const contributors = desk.readModels.getStateSnapshot().contributors;

      expect(contributors).toEqual([
        {
          id: ada,
          name: 'Ada Finch',
          expertise: ['corporate_finance'],
          available: true,
          activeLoad: 2,
          activeTasks: [
            { taskId: first, title: 'First', assignmentStatus: 'accepted' },
            { taskId: second, title: 'Second', assignmentStatus: 'offered' },
          ],
        },
        {
          id: ben,
          name: 'Ben Ortiz',
          expertise: ['corporate_finance', 'financial_engineering'],
          available: true,
          activeLoad: 0,
          activeTasks: [],
        },
        {
          id: cora,
          name: 'Cora Blake',
          expertise: ['corporate_finance'],
          available: false,
          activeLoad: 0,
          activeTasks: [],
        },
      ]);
    });

    it('carries the newest 40 events, newest first, each naming its task', () => {
      const taskId = desk.createTask({ title: 'The only task' });
      // 2 events so far; 50 more, one per second, alternating availability.
      for (let toggle = 1; toggle <= 50; toggle += 1) {
        desk.clock.advance(SECOND);
        desk.service.setContributorAvailability(cora, toggle % 2 === 0);
      }
      desk.clock.advance(SECOND);
      desk.engineSelects(taskId, ada);

      const recent = desk.readModels.getStateSnapshot().recentEvents;

      expect(recent).toHaveLength(40);
      expect(recent[0]).toMatchObject({
        type: 'routing.matched',
        taskId,
        taskTitle: 'The only task',
        at: T0 + 51 * SECOND,
      });
      expect(recent[1]).toMatchObject({
        type: 'contributor.availability_changed',
        taskId: null,
        taskTitle: null,
      });
      const newestFirst = [...recent].sort((a, b) => b.at - a.at || b.id - a.id);
      expect(recent).toEqual(newestFirst);
    });

    it('orders events written in the same instant by the order they were written', () => {
      desk.createTask();

      const recent = desk.readModels.getStateSnapshot().recentEvents;

      expect(recent.map((event) => event.type)).toEqual(['routing.started', 'task.created']);
    });
  });

  describe('task detail', () => {
    it('is undefined for a task that does not exist', () => {
      expect(desk.readModels.getTaskDetail(404)).toBeUndefined();
    });

    it('lists requests and assignments newest first and events oldest first', () => {
      const taskId = desk.createTask({ title: 'Three attempts' });
      desk.engineSelects(taskId, ada);
      desk.clock.advance(MINUTE);
      desk.service.rerouteTask(taskId, desk.version(taskId), 'realistic');
      desk.engineSelects(taskId, ben);
      desk.clock.advance(MINUTE);
      desk.service.rerouteTask(taskId, desk.version(taskId), 'realistic');

      const task = desk.detail(taskId);

      expect(task.requests.map((request) => request.attempt)).toEqual([3, 2, 1]);
      expect(task.assignments.map((assignment) => assignment.contributorName)).toEqual([
        'Ben Ortiz',
        'Ada Finch',
      ]);
      expect(task.assignments[0]).toMatchObject({
        source: 'engine',
        requestId: task.requests[1]?.id,
        expertiseOverride: false,
      });
      const oldestFirst = [...task.events].sort((a, b) => a.at - b.at || a.id - b.id);
      expect(task.events).toEqual(oldestFirst);
      expect(task.events[0]).toMatchObject({ type: 'task.created', taskTitle: 'Three attempts' });
    });

    it('lists everyone for the offer picker: matching expertise first, then by name', () => {
      desk.addContributor('Zoe Adler', ['financial_engineering']);
      desk.addContributor('Abe Young', ['banking'], false);
      const taskId = desk.createTask({ expertise: 'corporate_finance' });

      const picker = desk.detail(taskId).assignCandidates;

      expect(picker.map((candidate) => [candidate.name, candidate.matchesExpertise])).toEqual([
        ['Ada Finch', true],
        ['Ben Ortiz', true],
        ['Cora Blake', true],
        ['Abe Young', false],
        ['Zoe Adler', false],
      ]);
    });

    it('marks in the picker who cannot be chosen, who holds the task, and how earlier tries ended', () => {
      const other = desk.createTask({ title: 'Something else Ben holds' });
      desk.engineSelects(other, ben);
      const taskId = desk.createTask({ title: 'The task in question' });
      desk.engineSelects(taskId, ada);
      desk.service.respondToAssignment(desk.activeAssignmentId(taskId), 'decline', null);
      desk.service.offerTask(taskId, desk.version(taskId), ben);
      desk.service.setContributorAvailability(cora, false);

      const picker = desk.detail(taskId).assignCandidates;

      expect(picker).toEqual([
        {
          contributorId: ada,
          name: 'Ada Finch',
          expertise: ['corporate_finance'],
          available: true,
          activeLoad: 0,
          matchesExpertise: true,
          isCurrentAssignee: false,
          priorOutcome: 'declined',
          selectable: true,
        },
        {
          contributorId: ben,
          name: 'Ben Ortiz',
          expertise: ['corporate_finance', 'financial_engineering'],
          available: true,
          activeLoad: 2,
          matchesExpertise: true,
          isCurrentAssignee: true,
          priorOutcome: null,
          selectable: false,
        },
        {
          contributorId: cora,
          name: 'Cora Blake',
          expertise: ['corporate_finance'],
          available: false,
          activeLoad: 0,
          matchesExpertise: true,
          isCurrentAssignee: false,
          priorOutcome: null,
          selectable: false,
        },
      ]);
    });

    it('shows who a re-route would consider, leaving out the current assignee', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);
      desk.service.setContributorAvailability(cora, false);

      expect(desk.detail(taskId).routeCandidates).toEqual({
        eligible: [{ contributorId: ben, name: 'Ben Ortiz', activeLoad: 0 }],
        excluded: [
          { contributorId: ada, name: 'Ada Finch', reason: 'current_assignee' },
          { contributorId: cora, name: 'Cora Blake', reason: 'unavailable' },
        ],
      });
    });

    it('offers nobody for a closed task', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);
      desk.accept(taskId);
      desk.service.completeTask(taskId, 3);

      const task = desk.detail(taskId);

      expect(task.routeCandidates).toEqual({ eligible: [], excluded: [] });
      expect(task.assignCandidates.every((candidate) => !candidate.selectable)).toBe(true);
      expect(task.assignCandidates.find((candidate) => candidate.contributorId === ada))
        .toMatchObject({ isCurrentAssignee: false, priorOutcome: null });
    });
  });

  describe('late suggestion', () => {
    /** A task whose first request was superseded by a re-route and then answered with `pick`. */
    function taskWithLateAnswer(pick: Id): Id {
      const taskId = desk.createTask();
      const firstRequest = desk.pendingRequestId(taskId);
      desk.clock.advance(30 * SECOND);
      desk.service.rerouteTask(taskId, 1, 'realistic');
      desk.clock.advance(5 * SECOND);
      desk.engine.answer(firstRequest, { kind: 'match', contributorId: pick });
      return taskId;
    }

    it('is the pick of a superseded request that answered late with a match', () => {
      const taskId = taskWithLateAnswer(ada);

      expect(desk.detail(taskId).lateSuggestion).toEqual({
        requestId: desk.detail(taskId).requests[1]?.id,
        attempt: 1,
        contributorId: ada,
        contributorName: 'Ada Finch',
        returnedAt: T0 + 35 * SECOND,
      });
    });

    it('is absent when the late answer was "no match"', () => {
      const taskId = desk.createTask();
      const firstRequest = desk.pendingRequestId(taskId);
      desk.service.rerouteTask(taskId, 1, 'realistic');
      desk.engine.answer(firstRequest, { kind: 'no_match' });

      expect(desk.detail(taskId).lateSuggestion).toBeNull();
    });

    it('is absent while the pick is unavailable, and comes back when they are available again', () => {
      const taskId = taskWithLateAnswer(ada);

      desk.service.setContributorAvailability(ada, false);
      expect(desk.detail(taskId).lateSuggestion).toBeNull();

      desk.service.setContributorAvailability(ada, true);
      expect(desk.detail(taskId).lateSuggestion).toMatchObject({ contributorName: 'Ada Finch' });
    });

    it('is absent once the pick has held the task', () => {
      const taskId = taskWithLateAnswer(ada);
      desk.engineSelects(taskId, ada);
      desk.service.respondToAssignment(desk.activeAssignmentId(taskId), 'decline', null);

      expect(desk.detail(taskId)).toMatchObject({ status: 'needs_attention', lateSuggestion: null });
    });

    it('prefers the most recent late answer that can still be used', () => {
      const taskId = desk.createTask();
      const firstRequest = desk.pendingRequestId(taskId);
      desk.service.rerouteTask(taskId, 1, 'realistic');
      const secondRequest = desk.pendingRequestId(taskId);
      desk.service.rerouteTask(taskId, 2, 'realistic');

      // The second attempt answers first, the first attempt after it.
      desk.clock.advance(10 * SECOND);
      desk.engine.answer(secondRequest, { kind: 'match', contributorId: ben });
      desk.clock.advance(10 * SECOND);
      desk.engine.answer(firstRequest, { kind: 'match', contributorId: ada });

      expect(desk.detail(taskId).lateSuggestion).toMatchObject({
        attempt: 1,
        contributorName: 'Ada Finch',
      });

      // When the most recent pick stops being usable, the earlier one takes its place.
      desk.service.setContributorAvailability(ada, false);
      expect(desk.detail(taskId).lateSuggestion).toMatchObject({
        attempt: 2,
        contributorName: 'Ben Ortiz',
      });
    });

    it('stays while the task is offered to someone else, and goes once anyone accepts or the task closes', () => {
      const taskId = taskWithLateAnswer(ada);

      desk.engineSelects(taskId, ben);
      expect(desk.detail(taskId)).toMatchObject({
        status: 'offered',
        lateSuggestion: { contributorName: 'Ada Finch' },
      });

      desk.accept(taskId);
      expect(desk.detail(taskId)).toMatchObject({ status: 'assigned', lateSuggestion: null });

      desk.service.cancelTask(taskId, desk.version(taskId));
      expect(desk.detail(taskId)).toMatchObject({ status: 'cancelled', lateSuggestion: null });
    });
  });
  describe('the explanation of a task with no one to route to', () => {
    it('is composed from who is eligible now, so it cannot go stale', () => {
      const dee = desk.addContributor('Dee Marsh', ['banking'], false);
      const taskId = desk.createTask({ expertise: 'banking' });
      expect(desk.detail(taskId)).toMatchObject({
        status: 'needs_attention',
        attentionReason: 'no_candidates',
        attentionDetail: 'No one left to route to: Dee Marsh (unavailable)',
      });
      const versionBefore = desk.version(taskId);

      desk.service.setContributorAvailability(dee, true);

      const expected = 'No one was eligible when routing was last tried. Eligible now: Dee Marsh.';
      expect(desk.detail(taskId).attentionDetail).toBe(expected);
      const summary = desk.readModels.getStateSnapshot().tasks.find((task) => task.id === taskId);
      expect(summary?.attentionDetail).toBe(expected);
      // Only the explanation is recomputed: the task itself did not move.
      expect(desk.version(taskId)).toBe(versionBefore);
    });

    it('names the current exclusions while still nobody is eligible', () => {
      desk.addContributor('Dee Marsh', ['banking'], false);
      const taskId = desk.createTask({ expertise: 'banking' });

      desk.addContributor('Eli Stone', ['banking'], false);

      expect(desk.detail(taskId).attentionDetail).toBe(
        'No one left to route to: Dee Marsh (unavailable), Eli Stone (unavailable)',
      );
    });

    it('leaves every other attention detail as it was written', () => {
      const taskId = desk.createTask();
      desk.engineSelects(taskId, ada);
      desk.service.respondToAssignment(desk.activeAssignmentId(taskId), 'decline', 'Too busy');

      desk.service.setContributorAvailability(ben, false);

      expect(desk.detail(taskId).attentionDetail).toBe('Declined by Ada Finch — "Too busy"');
    });
  });
});
