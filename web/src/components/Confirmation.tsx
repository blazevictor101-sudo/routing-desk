import { useFocusOnMount } from '../hooks/useFocusOnMount';
import type { ConfirmStep } from '../lib/taskActions';

interface ConfirmationProps {
  step: ConfirmStep;
  isRunning: boolean;
  onConfirm: () => void;
  onKeep: () => void;
}

/**
 * Asks before an action that takes a task away from someone or ends it. Inline in the
 * drawer rather than a browser dialog, so the task it is about stays in view.
 */
export function Confirmation({ step, isRunning, onConfirm, onKeep }: ConfirmationProps) {
  const ref = useFocusOnMount<HTMLDivElement>();

  return (
    <div ref={ref} tabIndex={-1} className="confirm" role="group" aria-labelledby="confirm-question">
      <p id="confirm-question" className="confirm__question">
        {step.question}
      </p>
      <p className="confirm__consequence">{step.consequence}</p>
      <div className="button-row">
        <button type="button" className="button button--primary" disabled={isRunning} onClick={onConfirm}>
          {step.confirmLabel}
        </button>
        <button type="button" className="button" onClick={onKeep}>
          {step.keepLabel}
        </button>
      </div>
    </div>
  );
}
