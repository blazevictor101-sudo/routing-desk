import { taskRef } from '../../../shared/format';
import type { TaskClassification } from '../../../shared/queue';
import type { Id, TaskDetail, TaskSummary } from '../../../shared/types';
import { holderName } from './wording';

/** An operator command on one task, as the server's task endpoints understand it. */
export type TaskCommand =
  | { kind: 'reroute' }
  | { kind: 'assign'; contributorId: Id; contributorName: string }
  | { kind: 'cancel' }
  | { kind: 'complete' };

/** A manual offer. The name travels with the id so messages can say who it was for. */
export function offerCommand(contributorId: Id, contributorName: string): TaskCommand {
  return { kind: 'assign', contributorId, contributorName };
}

/** One click: the command is sent with the version on screen at that click. */
export interface RunStep {
  kind: 'run';
  command: TaskCommand;
}

/** Opens the offer picker; the operator's choice there becomes an `assign` command. */
export interface PickStep {
  kind: 'pick';
}

/** Asks first, saying who loses the task. */
export interface ConfirmStep {
  kind: 'confirm';
  command: TaskCommand;
  question: string;
  consequence: string;
  confirmLabel: string;
  /** The way out. Never "Cancel", which on this screen means cancelling the task. */
  keepLabel: string;
}

export type ActionStep = RunStep | PickStep | ConfirmStep;

export type ActionEmphasis = 'primary' | 'default' | 'quiet';

export interface TaskAction {
  key: 'reroute' | 'offer' | 'cancel' | 'complete';
  /** Names the consequence, so it changes with the task's state. */
  label: string;
  emphasis: ActionEmphasis;
  /** Why the action cannot be used right now; null when it can. */
  disabledReason: string | null;
  step: ActionStep;
}

/** The actions the drawer's Now block offers, in order, for the task as it is. */
export function listTaskActions(
  task: TaskDetail,
  classification: TaskClassification,
): TaskAction[] {
  switch (task.status) {
    case 'routing':
      // Inside the window the engine is doing its job, so retrying is not offered:
      // the only reasons to step in are to take over or to cancel.
      return classification.flag === 'routing_overdue'
        ? [reroute(task, 'Retry routing', 'primary'), offer('Offer to…', 'default'), cancel(task)]
        : [offer('Offer to…', 'default'), cancel(task)];

    case 'offered':
      return [
        reroute(task, 'Withdraw offer and re-route', 'default'),
        offer('Offer to someone else…', 'default'),
        cancel(task),
      ];

    case 'assigned':
      return [markCompleted(), takeBack(task), offer('Reassign…', 'quiet'), cancel(task)];

    case 'needs_attention':
      // With nobody eligible a retry lands straight back here, so the manual offer leads.
      return task.attentionReason === 'no_candidates'
        ? [offer('Offer to…', 'primary'), reroute(task, 'Retry routing', 'default'), cancel(task)]
        : [reroute(task, 'Retry routing', 'primary'), offer('Offer to…', 'default'), cancel(task)];

    case 'completed':
    case 'cancelled':
      return [];
  }
}

/**
 * What moving the task on does to whatever holds it now. Re-route, manual offer and
 * cancel all supersede the pending request and withdraw the active assignment, so one
 * sentence serves every confirmation, the picker and the conflict banner.
 * Null when nothing would be displaced.
 */
export function describeDisplacement(task: TaskSummary): string | null {
  switch (task.status) {
    case 'routing':
      return task.currentRequest
        ? `Attempt ${task.currentRequest.attempt} is still pending and will be superseded: if it answers later, the answer is recorded but not applied.`
        : null;
    case 'offered':
      return `The open offer to ${holderName(task)} will be withdrawn.`;
    case 'assigned':
      return `${holderName(task)} has accepted this task and will lose it.`;
    case 'needs_attention':
    case 'completed':
    case 'cancelled':
      return null;
  }
}

function reroute(task: TaskDetail, label: string, emphasis: ActionEmphasis): TaskAction {
  return {
    key: 'reroute',
    label: withEligibleCount(label, task),
    emphasis,
    disabledReason: rerouteRefusal(task),
    step: { kind: 'run', command: { kind: 'reroute' } },
  };
}

/** Re-routing an accepted assignment takes work away from someone, so it asks first. */
function takeBack(task: TaskDetail): TaskAction {
  const holder = holderName(task);
  return {
    key: 'reroute',
    label: withEligibleCount('Take back and re-route', task),
    emphasis: 'quiet',
    disabledReason: rerouteRefusal(task),
    step: {
      kind: 'confirm',
      command: { kind: 'reroute' },
      question: `Take this task back from ${holder} and re-route it?`,
      consequence: `${holder} has accepted this task and will lose it.`,
      confirmLabel: 'Take back and re-route',
      keepLabel: `Leave it with ${holder}`,
    },
  };
}

function offer(label: string, emphasis: ActionEmphasis): TaskAction {
  return { key: 'offer', label, emphasis, disabledReason: null, step: { kind: 'pick' } };
}

function markCompleted(): TaskAction {
  return {
    key: 'complete',
    label: 'Mark completed',
    emphasis: 'primary',
    disabledReason: null,
    step: { kind: 'run', command: { kind: 'complete' } },
  };
}

function cancel(task: TaskDetail): TaskAction {
  const displaced = describeDisplacement(task) ?? 'Nobody holds this task right now.';
  return {
    key: 'cancel',
    label: 'Cancel task',
    emphasis: 'quiet',
    disabledReason: null,
    step: {
      kind: 'confirm',
      command: { kind: 'cancel' },
      question: `Cancel ${taskRef(task.id)}?`,
      consequence: `${displaced} A cancelled task cannot be reopened.`,
      confirmLabel: 'Cancel task',
      keepLabel: 'Keep task',
    },
  };
}

function withEligibleCount(label: string, task: TaskDetail): string {
  return `${label} · ${task.routeCandidates.eligible.length} eligible`;
}

/**
 * The server refuses a re-route that would withdraw a live assignment only to find
 * nobody else to route to (the re-route guard, DESIGN §4), so the button says so up
 * front. With no active assignment a re-route with nobody eligible is allowed: it ends
 * in "no one left to route to", which is the truth.
 */
function rerouteRefusal(task: TaskDetail): string | null {
  if (task.currentAssignment === null || task.routeCandidates.eligible.length > 0) return null;
  return `No one else is eligible, so re-routing would only take the task away from ${task.currentAssignment.contributorName}.`;
}
