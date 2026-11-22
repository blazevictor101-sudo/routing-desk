import type { TaskClassification } from '../../../shared/queue';
import type { AppConfig, Millis, TaskDetail } from '../../../shared/types';
import { useFocusOnMount } from '../hooks/useFocusOnMount';
import type { TaskCommands } from '../hooks/useTaskCommands';
import { describeCommand, staleDecisionMessage } from '../lib/commandFeedback';
import { describeLateOffer, describeNow } from '../lib/nowCopy';
import { describeDisplacement, listTaskActions, offerCommand } from '../lib/taskActions';
import type { ActionEmphasis, TaskCommand } from '../lib/taskActions';
import { Confirmation } from './Confirmation';
import { OfferPicker } from './OfferPicker';

const BUTTON_CLASS: Record<ActionEmphasis, string> = {
  primary: 'button button--primary',
  default: 'button',
  quiet: 'button button--quiet',
};

interface NowBlockProps {
  task: TaskDetail;
  classification: TaskClassification;
  now: Millis;
  config: AppConfig;
  commands: TaskCommands;
  /** Called when a picker or confirmation goes away, taking the focused control with it. */
  onDecisionClosed: () => void;
}

/**
 * What is happening to the task right now, what each option will do, and the options
 * themselves. The action buttons give way to the offer picker or a confirmation while
 * one is open, so there is only ever one thing to answer.
 */
export function NowBlock(props: NowBlockProps) {
  const { task, classification, now, config, commands, onDecisionClosed } = props;
  const { feedback, isRunning } = commands;
  const copy = describeNow(task, classification, now, config);
  const actions = listTaskActions(task, classification);
  const lateOffer = describeLateOffer(task);
  const suggestion = lateOffer?.suggestion ?? null;
  const { decision } = commands;
  // R5, shown as early as it can be. A picker or confirmation is opened against one
  // version of the task. If the task moves on while it is open — the engine answers, the
  // contributor responds — redrawing it against the new state would shift the choices
  // under the operator's cursor and invite a click on the wrong one. So it is replaced by
  // a notice, and the operator starts again from the actions for the task as it is now.
  // The server's version check stays as the backstop for a change that lands mid-click.
  // "Newer", not "different": versions only go up, and a drawer still showing a cached,
  // older copy of the task while it refetches is not the task changing.
  const decisionIsStale = decision !== null && task.version > decision.expectedVersion;
  const openStep = decision !== null && !decisionIsStale ? decision.step : null;

  function answerDecision(command: TaskCommand) {
    commands.confirm(command);
    onDecisionClosed();
  }

  function leaveDecision() {
    commands.abandon();
    onDecisionClosed();
  }

  return (
    <section className={`block now now--${copy.tone}`} aria-labelledby="now-heading">
      <h3 id="now-heading" className="block__label">
        Now
      </h3>
      <p className="now__headline">{copy.headline}</p>
      {copy.paragraphs.map((paragraph) => (
        <p key={paragraph} className="now__text">
          {paragraph}
        </p>
      ))}
      {copy.flagNote && <p className="now__flag">{copy.flagNote}</p>}
      {copy.guidance && <p className="now__guidance">{copy.guidance}</p>}

      {suggestion && (
        <p className="now__suggestion">
          <span>
            Attempt {suggestion.attempt} answered late and suggested {suggestion.contributorName}.
            {lateOffer?.displacement && (
              <span className="now__suggestion-cost"> If you offer it to them: {lateOffer.displacement}</span>
            )}
          </span>
          <button
            type="button"
            className="button button--small"
            disabled={isRunning}
            onClick={() =>
              commands.start(task, {
                kind: 'run',
                command: offerCommand(suggestion.contributorId, suggestion.contributorName),
              })
            }
          >
            Offer to {suggestion.contributorName}
          </button>
        </p>
      )}

      {feedback?.kind === 'failed' && (
        <ActionFailure
          command={feedback.command}
          message={feedback.message}
          onDismiss={commands.dismissFeedback}
        />
      )}

      {decisionIsStale && (
        <StaleDecision message={staleDecisionMessage(task)} onAcknowledge={leaveDecision} />
      )}

      {decision === null && actions.length > 0 && (
        <div className="now__actions">
          <div className="button-row">
            {actions.map((action) => (
              <button
                key={action.key}
                type="button"
                className={BUTTON_CLASS[action.emphasis]}
                disabled={isRunning || action.disabledReason !== null}
                aria-describedby={action.disabledReason ? `why-not-${action.key}` : undefined}
                // The version sent — or captured by the picker or confirmation this
                // opens — is the one on screen at this click.
                onClick={() => commands.start(task, action.step)}
              >
                {action.label}
              </button>
            ))}
          </div>
          {actions.map(
            (action) =>
              action.disabledReason && (
                <p key={action.key} id={`why-not-${action.key}`} className="now__why-not">
                  {action.disabledReason}
                </p>
              ),
          )}
        </div>
      )}

      {openStep?.kind === 'confirm' && (
        <Confirmation
          step={openStep}
          isRunning={isRunning}
          onConfirm={() => answerDecision(openStep.command)}
          onKeep={leaveDecision}
        />
      )}

      {openStep?.kind === 'pick' && (
        <OfferPicker
          task={task}
          consequence={describeDisplacement(task)}
          isRunning={isRunning}
          onOffer={(candidate) =>
            answerDecision(offerCommand(candidate.contributorId, candidate.name))
          }
          onBack={leaveDecision}
        />
      )}
    </section>
  );
}

interface StaleDecisionProps {
  message: string;
  onAcknowledge: () => void;
}

/**
 * Stands where the picker or confirmation was. Its only control closes it: a click
 * already on its way to the old picker can land here without doing anything to the task.
 */
function StaleDecision({ message, onAcknowledge }: StaleDecisionProps) {
  const ref = useFocusOnMount<HTMLDivElement>();

  return (
    <div ref={ref} tabIndex={-1} className="conflict" role="alert">
      <p className="conflict__message">{message}</p>
      <div className="button-row">
        <button type="button" className="button" onClick={onAcknowledge}>
          Show current actions
        </button>
      </div>
    </div>
  );
}

interface ActionFailureProps {
  command: TaskCommand;
  /** The server's own sentence, or why the server could not be asked. */
  message: string;
  onDismiss: () => void;
}

/** A refused or failed action, said in words, next to the actions it belongs to. */
function ActionFailure({ command, message, onDismiss }: ActionFailureProps) {
  const ref = useFocusOnMount<HTMLDivElement>();

  return (
    <div ref={ref} tabIndex={-1} className="inline-error" role="alert">
      <p>
        <strong>{describeCommand(command)} was not applied.</strong> {message}
      </p>
      <button type="button" className="button button--quiet button--small" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}
