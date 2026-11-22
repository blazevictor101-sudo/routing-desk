import { TERMINAL_TASK_STATUSES } from '../../../shared/types';
import type { Id, TaskDetail, TaskSummary } from '../../../shared/types';
import { ApiError } from '../api/client';
import { attentionHeadline } from './statusCell';
import { describeDisplacement } from './taskActions';
import type { TaskCommand } from './taskActions';
import { holderName, withoutFinalStop } from './wording';

/** What the operator is told when a command did not go through. */
export type CommandFeedback =
  | {
      /** The task changed between the operator opening the action and the server seeing it (R5). */
      kind: 'conflict';
      taskId: Id;
      command: TaskCommand;
      /** The task as the server has it now; its version is what "Apply anyway" sends. */
      current: TaskDetail;
    }
  | {
      /** Refused (`invalid_state`, `validation`, `not_found`) or never arrived. */
      kind: 'failed';
      taskId: Id;
      command: TaskCommand;
      message: string;
    };

export function feedbackFromError(
  taskId: Id,
  command: TaskCommand,
  error: unknown,
): CommandFeedback {
  if (error instanceof ApiError && error.code === 'version_conflict' && error.task) {
    return { kind: 'conflict', taskId, command, current: error.task };
  }
  const message = error instanceof Error ? error.message : 'The action failed for an unknown reason.';
  return { kind: 'failed', taskId, command, message };
}

/** The command by name, for saying which action was not applied. */
export function describeCommand(command: TaskCommand): string {
  switch (command.kind) {
    case 'reroute':
      return 'Re-route';
    case 'assign':
      return `Offer to ${command.contributorName}`;
    case 'cancel':
      return 'Cancel task';
    case 'complete':
      return 'Mark completed';
  }
}

/** The conflict banner's message: what the task is now, and that nothing was applied. */
export function conflictMessage(current: TaskSummary): string {
  return `This task changed while you were deciding. ${describeStateNow(current)}. Your action was not applied.`;
}

/**
 * What replaces an open picker or confirmation the moment the task changes underneath
 * it. Nothing has been submitted at that point, so unlike the conflict banner there is
 * no refused action to describe.
 */
export function staleDecisionMessage(current: TaskSummary): string {
  return `This task changed while you were deciding. ${describeStateNow(current)}. Nothing was sent.`;
}

/** One sentence, without its full stop, saying where the task stands now. */
export function describeStateNow(task: TaskSummary): string {
  switch (task.status) {
    case 'routing':
      return task.currentRequest
        ? `It is now waiting on the routing engine (attempt ${task.currentRequest.attempt})`
        : 'It is now waiting on the routing engine';
    case 'offered':
      return `It is now offered to ${holderName(task)}`;
    case 'assigned':
      return `It is now assigned to ${holderName(task)}, who accepted it`;
    case 'needs_attention':
      return `It now needs a decision: ${withoutFinalStop(task.attentionDetail ?? attentionHeadline(task))}`;
    case 'completed':
      return 'It has been marked completed';
    case 'cancelled':
      return 'It has been cancelled';
  }
}

/**
 * Whether the conflict banner offers "Apply anyway". It does not when the server would
 * certainly refuse the command against the task as it is now: a button that can only
 * produce a second refusal is not a choice.
 */
export function canApplyAnyway(command: TaskCommand, current: TaskDetail): boolean {
  // Nothing can be applied to a closed task.
  if (TERMINAL_TASK_STATUSES.includes(current.status)) return false;

  switch (command.kind) {
    case 'assign':
      // The picker's own list says who the server would accept now: not the person who
      // holds the task, and not someone marked unavailable since the operator chose them.
      return (
        current.assignCandidates.find(
          (candidate) => candidate.contributorId === command.contributorId,
        )?.selectable === true
      );
    case 'complete':
      return current.status === 'assigned';
    case 'reroute':
      // The re-route guard (DESIGN §4): it would only take the task from its holder.
      return current.currentAssignment === null || current.routeCandidates.eligible.length > 0;
    case 'cancel':
      return true;
  }
}

/**
 * What applying the command now would take away, given the task's new state. The
 * operator decided against the old state, so the banner has to say who loses out in
 * the new one. Null when nothing would be displaced.
 */
export function applyAnywayWarning(command: TaskCommand, current: TaskSummary): string | null {
  // Completing a task ends its assignment as intended; it displaces nobody.
  if (command.kind === 'complete') return null;
  return describeDisplacement(current);
}
