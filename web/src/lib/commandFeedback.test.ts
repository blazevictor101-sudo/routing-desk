import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client';
import {
  applyAnywayWarning,
  canApplyAnyway,
  conflictMessage,
  describeCommand,
  feedbackFromError,
  staleDecisionMessage,
} from './commandFeedback';
import { offerCommand } from './taskActions';
import {
  assignCandidate,
  assignedTask,
  attentionTask,
  offeredTask,
  routingTask,
  taskDetail,
  twoEligible,
} from './testing/fixtures';

const offerToLee = offerCommand(2, 'Lee Okafor');

describe('feedbackFromError', () => {
  it('turns a version conflict into a conflict that carries the current task', () => {
    const current = offeredTask(2_000);
    const error = new ApiError(409, {
      error: { code: 'version_conflict', message: 'Task changed' },
      task: current,
    });
    expect(feedbackFromError(12, offerToLee, error)).toEqual({
      kind: 'conflict',
      taskId: 12,
      command: offerToLee,
      current,
    });
  });

  it("passes on the server's own message for a refusal", () => {
    const error = new ApiError(409, {
      error: { code: 'invalid_state', message: 'No one else is eligible to route to.' },
    });
    expect(feedbackFromError(12, { kind: 'reroute' }, error)).toEqual({
      kind: 'failed',
      taskId: 12,
      command: { kind: 'reroute' },
      message: 'No one else is eligible to route to.',
    });
  });

  it('treats a conflict that arrives without the task as a plain failure', () => {
    const error = new ApiError(409, { error: { code: 'version_conflict', message: 'Task changed' } });
    expect(feedbackFromError(12, { kind: 'cancel' }, error).kind).toBe('failed');
  });

  it('keeps the message of a network failure', () => {
    const feedback = feedbackFromError(12, { kind: 'cancel' }, new Error('The server could not be reached.'));
    expect(feedback).toMatchObject({ kind: 'failed', message: 'The server could not be reached.' });
  });
});

describe('conflictMessage', () => {
  it('says what the task is now, for every state it can have moved to', () => {
    const sentence = (state: string) =>
      `This task changed while you were deciding. ${state}. Your action was not applied.`;

    expect(conflictMessage(routingTask(1_000))).toBe(
      sentence('It is now waiting on the routing engine (attempt 1)'),
    );
    expect(conflictMessage(offeredTask(1_000))).toBe(sentence('It is now offered to Priya Raman'));
    expect(conflictMessage(assignedTask(1_000))).toBe(
      sentence('It is now assigned to Priya Raman, who accepted it'),
    );
    expect(conflictMessage(attentionTask('no_match', 'The engine found no match.'))).toBe(
      sentence('It now needs a decision: The engine found no match'),
    );
    expect(conflictMessage(taskDetail({ status: 'completed' }))).toBe(
      sentence('It has been marked completed'),
    );
    expect(conflictMessage(taskDetail({ status: 'cancelled' }))).toBe(
      sentence('It has been cancelled'),
    );
  });
});

describe('applying anyway', () => {
  it('is not offered once the task is closed', () => {
    expect(canApplyAnyway({ kind: 'cancel' }, taskDetail({ status: 'cancelled' }))).toBe(false);
    expect(canApplyAnyway({ kind: 'cancel' }, taskDetail({ status: 'completed' }))).toBe(false);
    expect(canApplyAnyway({ kind: 'cancel' }, offeredTask(1_000))).toBe(true);
  });

  // The picker's own list says who the server would accept: the holder and anyone
  // unavailable are not selectable.
  const lee = assignCandidate({ contributorId: 2, name: 'Lee Okafor' });
  const priya = assignCandidate({ contributorId: 1, name: 'Priya Raman' });
  const priyaHolding = { ...priya, isCurrentAssignee: true, selectable: false };

  it('is not offered for an offer to the person who now holds the task', () => {
    const toPriya = offerCommand(1, 'Priya Raman');
    const held = { assignCandidates: [priyaHolding, lee] };
    expect(canApplyAnyway(toPriya, offeredTask(1_000, {}, held))).toBe(false);
    expect(canApplyAnyway(toPriya, assignedTask(1_000, held))).toBe(false);
    expect(canApplyAnyway(offerToLee, offeredTask(1_000, {}, held))).toBe(true);
    expect(
      canApplyAnyway(toPriya, attentionTask('declined', 'd', { assignCandidates: [priya, lee] })),
    ).toBe(true);
  });

  it('is not offered for an offer to someone who has since been marked unavailable', () => {
    const leeUnavailable = { ...lee, available: false, selectable: false };
    const current = offeredTask(1_000, {}, { assignCandidates: [priyaHolding, leeUnavailable] });
    expect(canApplyAnyway(offerToLee, current)).toBe(false);
  });

  it('is not offered for completing a task that is not assigned', () => {
    expect(canApplyAnyway({ kind: 'complete' }, offeredTask(1_000))).toBe(false);
    expect(canApplyAnyway({ kind: 'complete' }, routingTask(1_000))).toBe(false);
    expect(canApplyAnyway({ kind: 'complete' }, attentionTask('declined', 'd'))).toBe(false);
    expect(canApplyAnyway({ kind: 'complete' }, assignedTask(1_000))).toBe(true);
  });

  it('is not offered for a re-route that would only take the task from its holder', () => {
    const reroute = { kind: 'reroute' } as const;
    // The fixtures have nobody eligible unless told otherwise.
    expect(canApplyAnyway(reroute, offeredTask(1_000))).toBe(false);
    expect(canApplyAnyway(reroute, assignedTask(1_000))).toBe(false);
    expect(canApplyAnyway(reroute, offeredTask(1_000, {}, { routeCandidates: twoEligible }))).toBe(true);
    // With nobody holding it, a re-route with nobody eligible is allowed by the server.
    expect(canApplyAnyway(reroute, attentionTask('declined', 'd'))).toBe(true);
    expect(canApplyAnyway(reroute, routingTask(1_000))).toBe(true);
  });

  it('warns who would lose the task in its new state', () => {
    expect(applyAnywayWarning({ kind: 'reroute' }, offeredTask(1_000))).toBe(
      'The open offer to Priya Raman will be withdrawn.',
    );
    expect(applyAnywayWarning(offerToLee, assignedTask(1_000))).toBe(
      'Priya Raman has accepted this task and will lose it.',
    );
  });

  it('has nothing to warn about when nobody is displaced', () => {
    expect(applyAnywayWarning({ kind: 'reroute' }, attentionTask('declined', 'd'))).toBeNull();
    expect(applyAnywayWarning({ kind: 'complete' }, assignedTask(1_000))).toBeNull();
  });
});

describe('describeCommand', () => {
  it('names each command, including who an offer was for', () => {
    expect(describeCommand({ kind: 'reroute' })).toBe('Re-route');
    expect(describeCommand(offerToLee)).toBe('Offer to Lee Okafor');
    expect(describeCommand({ kind: 'cancel' })).toBe('Cancel task');
    expect(describeCommand({ kind: 'complete' })).toBe('Mark completed');
  });
});

describe('staleDecisionMessage', () => {
  it('says what the task is now, and that nothing was sent', () => {
    expect(staleDecisionMessage(offeredTask(1_000))).toBe(
      'This task changed while you were deciding. It is now offered to Priya Raman. Nothing was sent.',
    );
  });
});
