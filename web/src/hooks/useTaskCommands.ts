import { useState } from 'react';
import type { EngineScenario, Id, TaskSummary } from '../../../shared/types';
import { useTaskCommandMutation } from '../api/queries';
import { feedbackFromError } from '../lib/commandFeedback';
import type { CommandFeedback } from '../lib/commandFeedback';
import type { ActionStep, ConfirmStep, PickStep, TaskCommand } from '../lib/taskActions';

/** A picker or confirmation the operator has opened and not yet answered. */
export interface OpenDecision {
  taskId: Id;
  /**
   * The task's version at the moment the operator opened this (R5). Captured at submit
   * instead, the conflict check could only ever fire inside the refetch latency — never
   * in the case it exists for: the engine answering while the operator is choosing.
   */
  expectedVersion: number;
  step: PickStep | ConfirmStep;
}

export interface TaskCommands {
  /** What is open on the task in the drawer, if anything. */
  decision: OpenDecision | null;
  /** Why the last command on the task in the drawer did not go through, if it did not. */
  feedback: CommandFeedback | null;
  /** True while a command is in flight. Every action button is disabled meanwhile. */
  isRunning: boolean;
  /** Begins an action: runs it at once, or opens its picker or confirmation in the drawer. */
  start: (task: TaskSummary, step: ActionStep) => void;
  /** Answers the open decision with the command it led to. */
  confirm: (command: TaskCommand) => void;
  /** Closes the open decision without doing anything. */
  abandon: () => void;
  /** After a conflict: sends the same command against the task as it is now. */
  applyAnyway: () => void;
  dismissFeedback: () => void;
}

interface UseTaskCommandsOptions {
  openTaskId: Id | null;
  openTask: (taskId: Id) => void;
  /** Simulation only: read when a command is sent, so it is always the selector's current value. */
  scenario: EngineScenario;
}

/**
 * Everything between "the operator clicked an action" and "the server answered".
 *
 * It lives above the drawer because queue rows start actions too, and a row action
 * that conflicts or is refused has to be explained in the drawer.
 */
export function useTaskCommands(options: UseTaskCommandsOptions): TaskCommands {
  const { openTaskId, openTask, scenario } = options;
  const mutation = useTaskCommandMutation();
  const [decision, setDecision] = useState<OpenDecision | null>(null);
  const [feedback, setFeedback] = useState<CommandFeedback | null>(null);

  // A decision or a piece of feedback belongs to one task. When the drawer closes or
  // moves to another task it is dropped — during render rather than in an effect, so
  // the next task is never drawn, even for one frame, with the previous task's picker.
  const [scopedTaskId, setScopedTaskId] = useState(openTaskId);
  if (scopedTaskId !== openTaskId) {
    setScopedTaskId(openTaskId);
    if (decision && decision.taskId !== openTaskId) setDecision(null);
    if (feedback && feedback.taskId !== openTaskId) setFeedback(null);
  }

  function run(taskId: Id, command: TaskCommand, expectedVersion: number) {
    setDecision(null);
    setFeedback(null);
    mutation.mutate(
      { taskId, command, expectedVersion, scenario },
      {
        onError: (error) => {
          setFeedback(feedbackFromError(taskId, command, error));
          // The explanation is shown in the drawer, so a failed row action opens it.
          openTask(taskId);
        },
      },
    );
  }

  function start(task: TaskSummary, step: ActionStep) {
    if (step.kind === 'run') {
      run(task.id, step.command, task.version);
      return;
    }
    setFeedback(null);
    setDecision({ taskId: task.id, expectedVersion: task.version, step });
    // Pickers and confirmations are drawn inside the drawer.
    openTask(task.id);
  }

  function confirm(command: TaskCommand) {
    if (decision) run(decision.taskId, command, decision.expectedVersion);
  }

  function applyAnyway() {
    if (feedback?.kind === 'conflict') {
      run(feedback.taskId, feedback.command, feedback.current.version);
    }
  }

  return {
    decision,
    feedback,
    isRunning: mutation.isPending,
    start,
    confirm,
    abandon: () => setDecision(null),
    applyAnyway,
    dismissFeedback: () => setFeedback(null),
  };
}
