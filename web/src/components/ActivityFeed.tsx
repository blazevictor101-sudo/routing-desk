import { taskRef } from '../../../shared/format';
import type { Id, Millis, TaskEventView } from '../../../shared/types';
import { formatEventTime, formatFullDateTime } from '../lib/time';
import { LoadState } from './LoadState';

interface ActivityFeedProps {
  /** Newest first. Null until the first snapshot has arrived. */
  events: readonly TaskEventView[] | null;
  now: Millis;
  loadError: Error | null;
  onRetryLoad: () => void;
  onOpenTask: (taskId: Id) => void;
}

export function ActivityFeed({ events, now, loadError, onRetryLoad, onOpenTask }: ActivityFeedProps) {
  return (
    <section className="panel" aria-labelledby="activity-heading">
      <h2 id="activity-heading" className="panel__title">
        Activity
      </h2>

      {events === null && (
        <LoadState
          loadingText="Loading activity…"
          failedText="Activity could not be loaded."
          error={loadError}
          onRetry={onRetryLoad}
        />
      )}

      {events?.length === 0 && <p className="panel__empty">Nothing has happened yet.</p>}

      {events !== null && events.length > 0 && (
        <ol className="activity">
          {events.map((event) => (
            <li key={event.id} className="activity__entry">
              <time
                className="activity__time"
                dateTime={new Date(event.at).toISOString()}
                title={formatFullDateTime(event.at)}
              >
                {formatEventTime(event.at, now)}
              </time>
              <ActivityMessage event={event} onOpenTask={onOpenTask} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

interface ActivityMessageProps {
  event: TaskEventView;
  onOpenTask: (taskId: Id) => void;
}

function ActivityMessage({ event, onOpenTask }: ActivityMessageProps) {
  const { taskId } = event;

  // Availability changes are about a contributor, not a task: there is nothing to open.
  if (taskId === null) return <span className="activity__message">{event.message}</span>;

  return (
    <button
      type="button"
      className="link-button activity__message"
      title={event.taskTitle ?? undefined}
      onClick={() => onOpenTask(taskId)}
    >
      <span className="mono activity__ref">{taskRef(taskId)}</span> {event.message}
    </button>
  );
}
