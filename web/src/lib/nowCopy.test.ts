import { describe, expect, it } from 'vitest';
import type { AssignmentView, TaskDetail } from '../../../shared/types';
import { actionableLateSuggestion, describeLateOffer, describeNow } from './nowCopy';
import {
  NOW,
  assignedTask,
  attentionTask,
  classify,
  config,
  offeredTask,
  routingTask,
  taskDetail,
  twoEligible,
} from './testing/fixtures';

const nowFor = (task: TaskDetail) => describeNow(task, classify(task), NOW, config);

describe('describeNow', () => {
  it('routing, within the window', () => {
    expect(nowFor(routingTask(14_000))).toEqual({
      tone: 'routing',
      headline: 'Waiting for the routing engine',
      paragraphs: [
        'Attempt 1 was sent 0:14 ago to 3 candidates. The engine usually answers within 0:05–0:20.',
      ],
      flagNote: null,
      guidance: null,
    });
  });

  it('does not pluralise a single candidate', () => {
    const task = routingTask(3_000, {
      currentRequest: {
        id: 32,
        attempt: 2,
        startedAt: NOW - 3_000,
        candidateCount: 1,
        scenario: 'realistic',
      },
    });
    expect(nowFor(task).paragraphs[0]).toContain('Attempt 2 was sent 0:03 ago to 1 candidate.');
  });

  it('routing, overdue: says what is known, what is not, and what each choice does', () => {
    expect(nowFor(routingTask(42_000))).toEqual({
      tone: 'attention',
      headline: 'No answer from the routing engine for 0:42',
      paragraphs: [
        'The engine usually answers within 0:05–0:20, and about 1 in 5 requests never answer. Nothing distinguishes a slow request from a dead one.',
        'This request is still live: if it answers, the result will be applied. If you retry or offer the task yourself, a late answer will be recorded but not applied.',
      ],
      flagNote: null,
      guidance: null,
    });
  });

  it('offered by the engine, fresh: no flag', () => {
    expect(nowFor(offeredTask(31_000))).toEqual({
      tone: 'offered',
      headline: 'Waiting for Priya Raman to respond',
      paragraphs: ['Offered by the routing engine 0:31 ago. Offers do not expire.'],
      flagNote: null,
      guidance: null,
    });
  });

  it('offered by an operator says so', () => {
    expect(nowFor(offeredTask(31_000, { source: 'operator' })).paragraphs).toEqual([
      'Offered by an operator 0:31 ago. Offers do not expire.',
    ]);
  });

  it('offered, unanswered: flags the silence without changing the offer', () => {
    expect(nowFor(offeredTask(730_000))).toMatchObject({
      tone: 'attention',
      headline: 'Waiting for Priya Raman to respond',
      flagNote: 'No response for 12:10.',
    });
  });

  it('offered to someone since marked unavailable', () => {
    expect(nowFor(offeredTask(5_000, { contributorAvailable: false })).flagNote).toBe(
      'Priya Raman has since been marked unavailable.',
    );
  });

  it('assigned', () => {
    expect(nowFor(assignedTask(2 * 3_600_000 + 4 * 60_000))).toMatchObject({
      tone: 'assigned',
      headline: 'Assigned to Priya Raman',
      paragraphs: ['Accepted 2h 4m ago. Routing is complete.'],
    });
  });

  it("needs attention: the reason as headline, the server's detail as body, and guidance", () => {
    const detail = 'Declined by Sofia Lindqvist — "At capacity until Thursday"';
    expect(nowFor(attentionTask('declined', detail, { routeCandidates: twoEligible }))).toEqual({
      tone: 'attention',
      headline: 'Offer declined',
      paragraphs: [detail],
      flagNote: null,
      guidance: 'Retrying will not offer it to the same person again: it would go to 2 candidates now.',
    });
  });

  describe('guidance for a task that needs a decision', () => {
    const hannahUnavailable = { contributorId: 7, name: 'Hannah Weiss', reason: 'unavailable' } as const;
    const tomasDeclined = { contributorId: 6, name: 'Tomás Herrera', reason: 'previously_declined' } as const;
    const oneEligible: TaskDetail['routeCandidates'] = {
      eligible: [{ contributorId: 3, name: 'Sofia Lindqvist', activeLoad: 1 }],
      excluded: [tomasDeclined],
    };
    const guidanceFor = (
      reason: Parameters<typeof attentionTask>[0],
      routeCandidates: TaskDetail['routeCandidates'],
    ) => nowFor(attentionTask(reason, 'detail', { routeCandidates })).guidance;

    it('says how many a retry would go to now, rather than "the same candidates"', () => {
      expect(guidanceFor('no_match', twoEligible)).toBe(
        'Retrying sends a new request: it would go to 2 candidates now.',
      );
      expect(guidanceFor('no_match', oneEligible)).toBe(
        'Retrying sends a new request: it would go to 1 candidate now.',
      );
      expect(guidanceFor('stale_match', twoEligible)).toBe(
        'Retrying sends a new request: it would go to 2 candidates now.',
      );
      expect(guidanceFor('assignment_failed', oneEligible)).toBe(
        'Retrying will not offer it to the same person again: it would go to 1 candidate now.',
      );
    });

    it('suggests marking a contributor available only when someone is out for that reason', () => {
      expect(guidanceFor('no_candidates', { eligible: [], excluded: [hannahUnavailable, tomasDeclined] })).toBe(
        'Offer it to someone directly, or mark a contributor available and retry.',
      );
      expect(guidanceFor('no_candidates', { eligible: [], excluded: [tomasDeclined] })).toBe(
        'Offer it to someone directly.',
      );
      // An unavailable contributor does not matter while a retry has somewhere to go.
      expect(
        guidanceFor('no_match', { eligible: oneEligible.eligible, excluded: [hannahUnavailable] }),
      ).not.toContain('available');
    });

    it('says a retry has no one to go to, whatever the reason was', () => {
      expect(guidanceFor('declined', { eligible: [], excluded: [tomasDeclined] })).toBe(
        'A retry would have no one to go to. Offer it to someone directly.',
      );
      expect(guidanceFor('no_match', { eligible: [], excluded: [hannahUnavailable] })).toBe(
        'A retry would have no one to go to. Offer it to someone directly, or mark a contributor available and retry.',
      );
    });

    it('says so when someone has become eligible since routing found no one', () => {
      expect(guidanceFor('no_candidates', oneEligible)).toBe(
        'Retrying sends a new request: it would go to 1 candidate now.',
      );
    });
  });

  it('a stale match whose cause is removed expertise is not headlined as "unavailable"', () => {
    const detail =
      'Attempt 1: the engine picked Priya Raman, whose Banking expertise was removed while routing was pending';
    const copy = nowFor(attentionTask('stale_match', detail));
    expect(copy.headline).not.toContain('no longer available');
    expect(copy.paragraphs).toEqual([detail]);
  });

  describe('a detail line that repeats the headline', () => {
    it('no_candidates: the phrase is said once, and the body is who was left out', () => {
      const task = attentionTask(
        'no_candidates',
        'No one left to route to: Hannah Weiss (unavailable), Tomás Herrera (declined earlier)',
      );
      const copy = nowFor(task);
      expect(copy.headline).toBe('No one left to route to');
      expect(copy.paragraphs).toEqual(['Hannah Weiss (unavailable), Tomás Herrera (declined earlier)']);
    });

    it('has no body at all when the detail is only the headline', () => {
      expect(nowFor(attentionTask('no_candidates', 'No one left to route to.')).paragraphs).toEqual([]);
    });

    it('leaves a detail that only begins with the same words alone', () => {
      const detail = 'The engine found no match among 3 candidates';
      expect(nowFor(attentionTask('no_match', detail)).paragraphs).toEqual([detail]);
    });

    it('leaves a detail that says something else alone', () => {
      const detail = 'No one was eligible when routing was last tried. Eligible now: Hannah Weiss.';
      expect(nowFor(attentionTask('no_candidates', detail)).paragraphs).toEqual([detail]);
    });
  });

  describe('describeLateOffer', () => {
    const lateSuggestion = {
      requestId: 31,
      attempt: 1,
      contributorId: 2,
      contributorName: 'Lee Okafor',
      returnedAt: NOW - 5_000,
    };

    it('says whose open offer the one-click offer would withdraw', () => {
      expect(describeLateOffer(offeredTask(5_000, {}, { lateSuggestion }))).toEqual({
        suggestion: lateSuggestion,
        displacement: 'The open offer to Priya Raman will be withdrawn.',
      });
    });

    it('says that a pending attempt would be superseded', () => {
      expect(describeLateOffer(routingTask(5_000, { lateSuggestion }))?.displacement).toBe(
        'Attempt 1 is still pending and will be superseded: if it answers later, the answer is recorded but not applied.',
      );
    });

    it('has nothing to add when nobody holds the task', () => {
      expect(describeLateOffer(attentionTask('declined', 'd', { lateSuggestion }))).toEqual({
        suggestion: lateSuggestion,
        displacement: null,
      });
    });

    it('is not offered once the task is assigned, or without a suggestion', () => {
      expect(describeLateOffer(assignedTask(5_000, { lateSuggestion }))).toBeNull();
      expect(describeLateOffer(offeredTask(5_000))).toBeNull();
    });
  });

  it('completed: a one-line summary naming whose work it was', () => {
    const finished: AssignmentView = {
      id: 51,
      taskId: 12,
      contributorId: 1,
      contributorName: 'Priya Raman',
      source: 'engine',
      requestId: 31,
      status: 'completed',
      reason: null,
      expertiseOverride: false,
      createdAt: NOW - 7_200_000,
      respondedAt: NOW - 7_000_000,
      endedAt: NOW - 600_000,
    };
    const task = taskDetail({
      status: 'completed',
      attentionReason: null,
      attentionDetail: null,
      updatedAt: NOW - 600_000,
      assignments: [finished],
    });
    expect(nowFor(task)).toMatchObject({
      tone: 'neutral',
      headline: 'Completed',
      paragraphs: ["Priya Raman's work was marked completed 10:00 ago."],
    });
  });

  it('cancelled: a one-line summary', () => {
    const task = taskDetail({
      status: 'cancelled',
      attentionReason: null,
      attentionDetail: null,
      updatedAt: NOW - 90_000,
    });
    expect(nowFor(task).paragraphs).toEqual(['Cancelled by an operator 1:30 ago.']);
  });
});

describe('actionableLateSuggestion', () => {
  const lateSuggestion = {
    requestId: 31,
    attempt: 1,
    contributorId: 2,
    contributorName: 'Lee Okafor',
    returnedAt: NOW - 5_000,
  };

  it('is offered while nobody has accepted the task', () => {
    expect(actionableLateSuggestion(routingTask(5_000, { lateSuggestion }))).toEqual(lateSuggestion);
    expect(actionableLateSuggestion(offeredTask(5_000, {}, { lateSuggestion }))).toEqual(lateSuggestion);
    expect(actionableLateSuggestion(attentionTask('declined', 'd', { lateSuggestion }))).toEqual(
      lateSuggestion,
    );
  });

  it('is withheld once the task is assigned or closed', () => {
    expect(actionableLateSuggestion(assignedTask(5_000, { lateSuggestion }))).toBeNull();
    expect(actionableLateSuggestion(taskDetail({ status: 'cancelled', lateSuggestion }))).toBeNull();
  });
});
