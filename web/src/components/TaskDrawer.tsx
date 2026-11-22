import { useEffect, useRef } from 'react';
import { taskRef } from '../../../shared/format';
import { classifyTask } from '../../../shared/queue';
import { EXPERTISE_LABELS } from '../../../shared/types';
import type { AppConfig, Id, Millis, TaskDetail } from '../../../shared/types';
import { useTaskQuery } from '../api/queries';
import { useShownLoadError } from '../hooks/useShownLoadError';
import type { TaskCommands } from '../hooks/useTaskCommands';
import { ConflictBanner } from './ConflictBanner';
import { LoadState } from './LoadState';
import { NowBlock } from './NowBlock';
import { PriorityMarker } from './PriorityMarker';
import { SimulationBlock } from './SimulationBlock';
import { TaskDetailsBlock } from './TaskDetailsBlock';
import { Timeline } from './Timeline';

interface TaskDrawerProps {
  taskId: Id;
  now: Millis;
  /** Null until the first snapshot has arrived. */
  config: AppConfig | null;
  commands: TaskCommands;
  onClose: () => void;
}

/**
 * The open task. It sits beside the queue rather than over it: the queue stays live
 * and clickable, so the drawer is a dialog region but not a modal one.
 */
export function TaskDrawer({ taskId, now, config, commands, onClose }: TaskDrawerProps) {
  const drawerRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<Element | null>(null);
  const taskQuery = useTaskQuery(taskId);
  const task = taskQuery.data;
  const loadError = useShownLoadError(taskId, taskQuery.error, task !== undefined);

  // Opening a task moves keyboard focus into the drawer, and remembers what had focus
  // — a queue row, a contributor's task link — so that closing can give it back.
  // When focus is already inside, it stays where it is: a picker or a conflict banner
  // focuses itself on mount, and child effects run before this one, so taking focus
  // here would pull it straight off the thing the operator was just sent to.
  useEffect(() => {
    const focused = document.activeElement;
    if (focused && drawerRef.current?.contains(focused)) return;
    openerRef.current = focused;
    drawerRef.current?.focus();
  }, [taskId]);

  useEffect(() => {
    return () => {
      const opener = openerRef.current;
      // The row may have left the queue while the drawer was open.
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      // An open modal dialog owns Escape: the browser closes it, and the drawer stays.
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) onClose();
    }
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  function focusDrawer() {
    drawerRef.current?.focus();
  }

  return (
    <div
      ref={drawerRef}
      tabIndex={-1}
      className="drawer"
      role="dialog"
      aria-label={task ? `${taskRef(taskId)}: ${task.title}` : `Task ${taskRef(taskId)}`}
    >
      <header className="drawer__header">
        <div className="drawer__heading">
          <p className="drawer__meta">
            <span className="mono">{taskRef(taskId)}</span>
            {task && <PriorityMarker priority={task.priority} />}
            {task && <span className="tag">{EXPERTISE_LABELS[task.expertise]}</span>}
          </p>
          {task && <h2 className="drawer__title">{task.title}</h2>}
        </div>
        <button type="button" className="button button--small" onClick={onClose}>
          Close <span className="drawer__key">Esc</span>
        </button>
      </header>

      <div className="drawer__body">
        {task && config ? (
          // Keyed by task so nothing left open on one task — an expanded timeline entry,
          // a half-typed simulation reason — carries over to the next.
          <TaskDrawerContent
            key={task.id}
            task={task}
            now={now}
            config={config}
            commands={commands}
            onControlGone={focusDrawer}
          />
        ) : (
          <LoadState
            loadingText="Loading task…"
            failedText={`${taskRef(taskId)} could not be loaded.`}
            error={loadError}
            onRetry={() => void taskQuery.refetch()}
          />
        )}
      </div>
    </div>
  );
}

interface TaskDrawerContentProps {
  task: TaskDetail;
  now: Millis;
  config: AppConfig;
  commands: TaskCommands;
  /**
   * A banner, picker or confirmation takes the control that was just used with it when
   * it goes. This puts focus back on the drawer so it does not fall to the page top.
   */
  onControlGone: () => void;
}

function TaskDrawerContent(props: TaskDrawerContentProps) {
  const { task, now, config, commands, onControlGone } = props;
  const { feedback } = commands;
  const classification = classifyTask(task, now, config);
  const assignment = task.currentAssignment;

  return (
    <>
      {feedback?.kind === 'conflict' && (
        <ConflictBanner
          command={feedback.command}
          current={feedback.current}
          isRunning={commands.isRunning}
          onApplyAnyway={() => {
            commands.applyAnyway();
            onControlGone();
          }}
          onDismiss={() => {
            commands.dismissFeedback();
            onControlGone();
          }}
        />
      )}

      <NowBlock
        task={task}
        classification={classification}
        now={now}
        config={config}
        commands={commands}
        onDecisionClosed={onControlGone}
      />

      {/* Keyed by assignment and its status so a reason typed for one offer never
          lingers into the next, or past an acceptance. */}
      <SimulationBlock
        key={assignment ? `${assignment.id}-${assignment.status}` : 'no-assignment'}
        task={task}
      />

      <Timeline events={task.events} requests={task.requests} now={now} />
      <TaskDetailsBlock task={task} now={now} />
    </>
  );
}
