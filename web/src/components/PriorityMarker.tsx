import { PRIORITY_LABELS } from '../../../shared/types';
import type { Priority } from '../../../shared/types';

/**
 * High is loud, low is quiet, and normal — the default — says nothing on screen, so
 * that a High marker is never one of many.
 */
export function PriorityMarker({ priority }: { priority: Priority }) {
  if (priority === 'normal') return <span className="visually-hidden">Normal priority</span>;

  return (
    <span className={`priority priority--${priority}`}>
      {PRIORITY_LABELS[priority]}
      <span className="visually-hidden"> priority</span>
    </span>
  );
}
