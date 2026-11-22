import { describe, expect, it } from 'vitest';
import type { TaskDetail } from '../../../shared/types';
import { describeDisplacement, listTaskActions } from './taskActions';
import type { TaskAction } from './taskActions';
import {
  assignedTask,
  attentionTask,
  classify,
  offeredTask,
  routingTask,
  taskDetail,
  twoEligible,
} from './testing/fixtures';

const actionsFor = (task: TaskDetail) => listTaskActions(task, classify(task));
const labelsOf = (actions: TaskAction[]) => actions.map((action) => action.label);

function actionNamed(actions: TaskAction[], key: TaskAction['key']): TaskAction {
  const action = actions.find((candidate) => candidate.key === key);
  if (!action) throw new Error(`Expected a "${key}" action among: ${labelsOf(actions).join(', ')}`);
  return action;
}

describe('listTaskActions — labels and order by situation', () => {
  it('routing within the window: take over or cancel, but no retry', () => {
    const actions = actionsFor(routingTask(14_000, { routeCandidates: twoEligible }));
    expect(labelsOf(actions)).toEqual(['Offer to…', 'Cancel task']);
    expect(actions.map((action) => action.emphasis)).toEqual(['default', 'quiet']);
  });

  it('routing overdue: retry leads, with the eligible count', () => {
    const actions = actionsFor(routingTask(42_000, { routeCandidates: twoEligible }));
    expect(labelsOf(actions)).toEqual(['Retry routing · 2 eligible', 'Offer to…', 'Cancel task']);
    expect(actions.map((action) => action.emphasis)).toEqual(['primary', 'default', 'quiet']);
  });

  it('offered: the labels name the consequence for the open offer', () => {
    const actions = actionsFor(offeredTask(31_000, {}, { routeCandidates: twoEligible }));
    expect(labelsOf(actions)).toEqual([
      'Withdraw offer and re-route · 2 eligible',
      'Offer to someone else…',
      'Cancel task',
    ]);
  });

  it('assigned: completing leads, and everything that takes the task away is quiet', () => {
    const actions = actionsFor(assignedTask(60_000, { routeCandidates: twoEligible }));
    expect(labelsOf(actions)).toEqual([
      'Mark completed',
      'Take back and re-route · 2 eligible',
      'Reassign…',
      'Cancel task',
    ]);
    expect(actions.map((action) => action.emphasis)).toEqual(['primary', 'quiet', 'quiet', 'quiet']);
  });

  it('needs attention: retry leads', () => {
    const actions = actionsFor(attentionTask('declined', 'd', { routeCandidates: twoEligible }));
    expect(labelsOf(actions)).toEqual(['Retry routing · 2 eligible', 'Offer to…', 'Cancel task']);
    expect(actions[0]?.emphasis).toBe('primary');
  });

  it('needs attention with no candidates: the manual offer leads instead', () => {
    const actions = actionsFor(attentionTask('no_candidates', 'd'));
    expect(labelsOf(actions)).toEqual(['Offer to…', 'Retry routing · 0 eligible', 'Cancel task']);
    expect(actions.map((action) => action.emphasis)).toEqual(['primary', 'default', 'quiet']);
  });

  it('closed tasks have no actions', () => {
    expect(actionsFor(taskDetail({ status: 'completed' }))).toEqual([]);
    expect(actionsFor(taskDetail({ status: 'cancelled' }))).toEqual([]);
  });
});

describe('listTaskActions — what a click does', () => {
  it('retry and withdraw-and-re-route are one click', () => {
    const overdue = actionsFor(routingTask(42_000, { routeCandidates: twoEligible }));
    const offered = actionsFor(offeredTask(31_000, {}, { routeCandidates: twoEligible }));
    const oneClick = { kind: 'run', command: { kind: 'reroute' } };
    expect(actionNamed(overdue, 'reroute').step).toEqual(oneClick);
    expect(actionNamed(offered, 'reroute').step).toEqual(oneClick);
  });

  it('every manual offer goes through the picker', () => {
    for (const task of [routingTask(14_000), offeredTask(31_000), assignedTask(60_000)]) {
      expect(actionNamed(actionsFor(task), 'offer').step).toEqual({ kind: 'pick' });
    }
  });

  it('taking back an accepted task asks first, naming who loses it', () => {
    const actions = actionsFor(assignedTask(60_000, { routeCandidates: twoEligible }));
    expect(actionNamed(actions, 'reroute').step).toEqual({
      kind: 'confirm',
      command: { kind: 'reroute' },
      question: 'Take this task back from Priya Raman and re-route it?',
      consequence: 'Priya Raman has accepted this task and will lose it.',
      confirmLabel: 'Take back and re-route',
      keepLabel: 'Leave it with Priya Raman',
    });
  });

  it('cancelling always asks first, naming who loses the task', () => {
    const consequenceOfCancelling = (task: TaskDetail) => {
      const step = actionNamed(actionsFor(task), 'cancel').step;
      return step.kind === 'confirm' ? step.consequence : null;
    };

    expect(consequenceOfCancelling(assignedTask(60_000))).toBe(
      'Priya Raman has accepted this task and will lose it. A cancelled task cannot be reopened.',
    );
    expect(consequenceOfCancelling(offeredTask(31_000))).toBe(
      'The open offer to Priya Raman will be withdrawn. A cancelled task cannot be reopened.',
    );
    expect(consequenceOfCancelling(attentionTask('declined', 'd'))).toBe(
      'Nobody holds this task right now. A cancelled task cannot be reopened.',
    );
  });

  it('marking completed is one click', () => {
    expect(actionNamed(actionsFor(assignedTask(60_000)), 'complete').step).toEqual({
      kind: 'run',
      command: { kind: 'complete' },
    });
  });
});

describe('listTaskActions — the re-route guard', () => {
  it('disables re-routing an offered task when nobody else is eligible, and says why', () => {
    const reroute = actionNamed(actionsFor(offeredTask(31_000)), 'reroute');
    expect(reroute.label).toBe('Withdraw offer and re-route · 0 eligible');
    expect(reroute.disabledReason).toBe(
      'No one else is eligible, so re-routing would only take the task away from Priya Raman.',
    );
  });

  it('disables taking back an assigned task when nobody else is eligible', () => {
    expect(actionNamed(actionsFor(assignedTask(60_000)), 'reroute').disabledReason).not.toBeNull();
  });

  it('keeps retry enabled at zero eligible when no assignment would be lost', () => {
    expect(actionNamed(actionsFor(routingTask(42_000)), 'reroute').disabledReason).toBeNull();
    expect(
      actionNamed(actionsFor(attentionTask('declined', 'd')), 'reroute').disabledReason,
    ).toBeNull();
  });

  it('enables re-routing an offered task as soon as someone else is eligible', () => {
    const actions = actionsFor(offeredTask(31_000, {}, { routeCandidates: twoEligible }));
    expect(actionNamed(actions, 'reroute').disabledReason).toBeNull();
  });
});

describe('describeDisplacement', () => {
  it('says what a pending request, an open offer and an accepted assignment each lose', () => {
    expect(describeDisplacement(routingTask(14_000))).toBe(
      'Attempt 1 is still pending and will be superseded: if it answers later, the answer is recorded but not applied.',
    );
    expect(describeDisplacement(offeredTask(31_000))).toBe(
      'The open offer to Priya Raman will be withdrawn.',
    );
    expect(describeDisplacement(assignedTask(60_000))).toBe(
      'Priya Raman has accepted this task and will lose it.',
    );
  });

  it('is null when nothing holds the task', () => {
    expect(describeDisplacement(attentionTask('no_match', 'd'))).toBeNull();
    expect(describeDisplacement(taskDetail({ status: 'cancelled' }))).toBeNull();
  });
});
