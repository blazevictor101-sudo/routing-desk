import { formatDuration } from '../../../shared/format';
import { EXPERTISE_LABELS, PRIORITY_LABELS } from '../../../shared/types';
import type { Millis, TaskDetail } from '../../../shared/types';
import { formatFullDateTime } from '../lib/time';

/** What the task is, as opposed to what is happening to it. */
export function TaskDetailsBlock({ task, now }: { task: TaskDetail; now: Millis }) {
  return (
    <section className="block" aria-labelledby="details-heading">
      <h3 id="details-heading" className="block__label">
        Details
      </h3>
      <dl className="details">
        <dt>Description</dt>
        <dd className="details__description">
          {task.description === '' ? (
            <span className="details__none">No description.</span>
          ) : (
            task.description
          )}
        </dd>
        <dt>Expertise</dt>
        <dd>{EXPERTISE_LABELS[task.expertise]}</dd>
        <dt>Priority</dt>
        <dd>{PRIORITY_LABELS[task.priority]}</dd>
        <dt>Created</dt>
        <dd>
          {formatFullDateTime(task.createdAt)} · {formatDuration(now - task.createdAt)} ago
        </dd>
      </dl>
    </section>
  );
}
