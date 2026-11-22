import type { TaskDetail } from '../../../shared/types';
import { useFocusOnMount } from '../hooks/useFocusOnMount';
import {
  applyAnywayWarning,
  canApplyAnyway,
  conflictMessage,
  describeCommand,
} from '../lib/commandFeedback';
import type { TaskCommand } from '../lib/taskActions';

interface ConflictBannerProps {
  /** The command that was refused. */
  command: TaskCommand;
  /** The task as the server has it now. */
  current: TaskDetail;
  isRunning: boolean;
  onApplyAnyway: () => void;
  onDismiss: () => void;
}

/**
 * Shown when the task changed between the operator opening an action and submitting
 * it (R5). Nothing is retried silently: the operator is told what the task is now and
 * decides again.
 */
export function ConflictBanner(props: ConflictBannerProps) {
  const { command, current, isRunning, onApplyAnyway, onDismiss } = props;
  // The banner sits at the top of the drawer, but the drawer may be scrolled down when
  // it appears (an open picker scrolls itself into view). Taking focus brings the
  // banner into view and puts the keyboard on the decision it asks for.
  const ref = useFocusOnMount<HTMLDivElement>();
  const canApply = canApplyAnyway(command, current);
  const warning = applyAnywayWarning(command, current);

  return (
    <div ref={ref} tabIndex={-1} className="conflict" role="alert" aria-live="assertive">
      <p className="conflict__message">{conflictMessage(current)}</p>
      <p className="conflict__action">Your action: {describeCommand(command)}.</p>
      {canApply && warning && (
        <p className="conflict__warning">Before you apply it anyway: {warning}</p>
      )}
      <div className="button-row">
        {canApply && (
          <button
            type="button"
            className="button button--primary"
            disabled={isRunning}
            onClick={onApplyAnyway}
          >
            Apply anyway
          </button>
        )}
        <button type="button" className="button" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    </div>
  );
}
