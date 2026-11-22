import { useState } from 'react';
import type { Queue as QueueSections, QueueSection } from '../../../shared/queue';
import type { AppConfig, Id, Millis, TaskSummary } from '../../../shared/types';
import type { RowAction } from '../lib/rowAction';
import { TaskRow } from './TaskRow';

interface SectionCopy {
  key: QueueSection;
  title: string;
  /** One quiet line for when the section has no tasks. */
  empty: string;
}

/** In the order an operator should read them. */
const SECTIONS: readonly SectionCopy[] = [
  { key: 'attention', title: 'Needs attention', empty: 'Nothing needs you right now.' },
  { key: 'in_flight', title: 'In flight', empty: 'Nothing is in flight.' },
  { key: 'assigned', title: 'Assigned', empty: 'Nothing is assigned.' },
  { key: 'closed', title: 'Closed', empty: 'Nothing has been closed yet.' },
];

interface QueueProps {
  queue: QueueSections;
  now: Millis;
  config: AppConfig;
  openTaskId: Id | null;
  actionsDisabled: boolean;
  onOpenTask: (taskId: Id) => void;
  onRowAction: (task: TaskSummary, action: RowAction) => void;
}

export function Queue(props: QueueProps) {
  const { queue, now, config, openTaskId, actionsDisabled, onOpenTask, onRowAction } = props;
  // Closed work is history: it stays out of the way until asked for.
  const [closedExpanded, setClosedExpanded] = useState(false);

  return (
    <div className="queue">
      {SECTIONS.map((section) => {
        const entries = queue[section.key];
        const isClosed = section.key === 'closed';
        const expanded = !isClosed || closedExpanded;
        const headingId = `queue-${section.key}`;

        return (
          <section
            key={section.key}
            className={`queue-section queue-section--${section.key}`}
            aria-labelledby={headingId}
          >
            <header className="queue-section__header">
              <h2 id={headingId} className="queue-section__title">
                {section.title}
              </h2>
              <span className="queue-section__count">{entries.length}</span>
              {isClosed && (
                <button
                  type="button"
                  className="button button--quiet button--small"
                  aria-expanded={closedExpanded}
                  onClick={() => setClosedExpanded(!closedExpanded)}
                >
                  {closedExpanded ? 'Hide' : 'Show'}
                </button>
              )}
            </header>

            {expanded && entries.length === 0 && (
              <p className="queue-section__empty">{section.empty}</p>
            )}

            {expanded && entries.length > 0 && (
              <ul className="queue-section__rows">
                {entries.map((entry) => (
                  <TaskRow
                    key={entry.task.id}
                    entry={entry}
                    now={now}
                    config={config}
                    isOpen={entry.task.id === openTaskId}
                    actionsDisabled={actionsDisabled}
                    onOpen={onOpenTask}
                    onAction={onRowAction}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
