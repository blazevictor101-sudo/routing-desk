import { useState } from 'react';
import type { SubmitEvent } from 'react';
import { ENGINE_SCENARIO_LABELS } from '../../../shared/types';
import type { TaskDetail } from '../../../shared/types';
import { useRespondMutation } from '../api/queries';
import { defaultReason } from '../lib/simulation';
import type { ReasonedResponse } from '../lib/simulation';

const REASON_SUBMIT_LABELS: Record<ReasonedResponse, string> = {
  decline: 'Decline with this reason',
  fail: 'Fail with this reason',
};

/**
 * The test rig, not the product: it plays the contributor, because there is no
 * contributor app, and it is the only place that shows how an engine request was
 * scripted. Nothing in here moves by itself — every response is a visible click.
 *
 * Renders nothing when there is neither a pending request nor an active assignment.
 */
export function SimulationBlock({ task }: { task: TaskDetail }) {
  const respond = useRespondMutation();
  // Which response is waiting for its reason to be confirmed, if any.
  const [reasonFor, setReasonFor] = useState<ReasonedResponse | null>(null);
  const [reason, setReason] = useState('');

  const assignment = task.currentAssignment;
  const pendingRequest = task.status === 'routing' ? task.currentRequest : null;
  if (!assignment && !pendingRequest) return null;

  function askForReason(response: ReasonedResponse) {
    if (!assignment) return;
    setReasonFor(response);
    setReason(defaultReason(response, assignment.status));
  }

  function accept() {
    if (assignment) respond.mutate({ assignmentId: assignment.id, body: { response: 'accept' } });
  }

  function submitReason(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!assignment || !reasonFor) return;
    const trimmed = reason.trim();
    respond.mutate({
      assignmentId: assignment.id,
      // An emptied reason is left out rather than sent as "".
      body: trimmed === '' ? { response: reasonFor } : { response: reasonFor, reason: trimmed },
    });
  }

  return (
    <section className="block sim-box simulation" aria-labelledby="simulation-heading">
      <h3 id="simulation-heading" className="sim-box__label">
        Simulation
      </h3>

      {pendingRequest && (
        <p className="simulation__script">
          This attempt is scripted as: {ENGINE_SCENARIO_LABELS[pendingRequest.scenario]}
        </p>
      )}

      {assignment && (
        <>
          <p className="simulation__who">Respond as {assignment.contributorName}:</p>
          <div className="button-row">
            {/* Only an open offer can be accepted or declined; an accepted one can still fail. */}
            {assignment.status === 'offered' && (
              <>
                <button type="button" className="button" disabled={respond.isPending} onClick={accept}>
                  Accept
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={respond.isPending}
                  onClick={() => askForReason('decline')}
                >
                  Decline…
                </button>
              </>
            )}
            <button
              type="button"
              className="button"
              disabled={respond.isPending}
              onClick={() => askForReason('fail')}
            >
              Fail…
            </button>
          </div>

          {reasonFor && (
            <form className="simulation__reason" onSubmit={submitReason}>
              <label className="field__label" htmlFor="simulation-reason">
                Reason
              </label>
              <input
                id="simulation-reason"
                className="field__input"
                type="text"
                autoFocus
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
              <button type="submit" className="button" disabled={respond.isPending}>
                {REASON_SUBMIT_LABELS[reasonFor]}
              </button>
            </form>
          )}

          <p className="simulation__caption">
            Stands in for the contributor — there is no contributor app.
          </p>
        </>
      )}

      {respond.error && (
        <p className="inline-error" role="alert">
          The response was not applied. {respond.error.message}
        </p>
      )}
    </section>
  );
}
