import type { MouseEvent } from 'react';
import { formatDuration, taskRef } from '../../../shared/format';
import type { ClassifiedTask } from '../../../shared/queue';
import { EXPERTISE_LABELS } from '../../../shared/types';
import type { AppConfig, Id, Millis, TaskSummary } from '../../../shared/types';
import { rowActionFor } from '../lib/rowAction';
import type { RowAction } from '../lib/rowAction';
import { describeStatusCell } from '../lib/statusCell';
import { PriorityMarker } from './PriorityMarker';
import { StatusCell } from './StatusCell';

interface TaskRowProps {
  entry: ClassifiedTask;
  now: Millis;
  config: AppConfig;
  /** True when this task is the one shown in the drawer. */
  isOpen: boolean;
  actionsDisabled: boolean;
  onOpen: (taskId: Id) => void;
  onAction: (task: TaskSummary, action: RowAction) => void;
}

export function TaskRow(props: TaskRowProps) {
  const { entry, now, config, isOpen, actionsDisabled, onOpen, onAction } = props;
  const { task, classification } = entry;
  const cell = describeStatusCell(task, classification, now, config);
  const action = rowActionFor(task, classification);
  const age = formatDuration(now - task.createdAt);

  function handleAction(event: MouseEvent<HTMLButtonElement>, chosen: RowAction) {
    // The whole row is a click target for opening the task; the action is not that.
    event.stopPropagation();
    onAction(task, chosen);
  }

  const className = `task-row task-row--${task.priority}${isOpen ? ' task-row--open' : ''}`;

  return (
    <li className={className} onClick={() => onOpen(task.id)}>
      <span className="task-row__priority">
        <PriorityMarker priority={task.priority} />
      </span>
      <span className="task-row__ref mono">{taskRef(task.id)}</span>
      {/*
        A real button, so the row can be reached and opened from the keyboard. It needs
        no handler of its own: its click bubbles to the row's.
      */}
      <button type="button" className="task-row__title" title={task.title}>
        {task.title}
      </button>
      <span className="task-row__expertise">
        <span className="tag">{EXPERTISE_LABELS[task.expertise]}</span>
      </span>
      <StatusCell cell={cell} />
      <span className="task-row__age" title={`Created ${age} ago`}>
        {age}
      </span>
      {action && (
        <button
          type="button"
          className="button button--small task-row__action"
          disabled={actionsDisabled}
          onClick={(event) => handleAction(event, action)}
        >
          {action.label}
        </button>
      )}
    </li>
  );
}
