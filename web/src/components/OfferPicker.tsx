import { useState } from 'react';
import type { SubmitEvent } from 'react';
import { EXPERTISE_LABELS } from '../../../shared/types';
import type {
  AssignCandidate,
  CurrentAssignmentSummary,
  Id,
  LateSuggestion,
  TaskDetail,
} from '../../../shared/types';
import { useFocusOnMount } from '../hooks/useFocusOnMount';
import { candidateFlags, groupCandidates } from '../lib/offerPicker';
import { ExpertiseTags } from './ExpertiseTags';

interface OfferPickerProps {
  task: TaskDetail;
  /** What offering the task to someone will take away from whoever holds it now. */
  consequence: string | null;
  isRunning: boolean;
  onOffer: (candidate: AssignCandidate) => void;
  onBack: () => void;
}

/**
 * The operator's override: anyone available may be offered the task. Everything the
 * automation would have weighed — expertise, load, how an earlier offer ended — is
 * shown rather than enforced.
 */
export function OfferPicker({ task, consequence, isRunning, onOffer, onBack }: OfferPickerProps) {
  const ref = useFocusOnMount<HTMLFormElement>();
  const [chosenId, setChosenId] = useState<Id | null>(null);
  const groups = groupCandidates(task.assignCandidates);
  const expertise = EXPERTISE_LABELS[task.expertise];
  const holderStatus = task.currentAssignment?.status ?? null;

  // Looked up again on every render: the list refreshes while the picker is open, and
  // someone chosen a moment ago may have been marked unavailable since.
  const chosen =
    task.assignCandidates.find(
      (candidate) => candidate.contributorId === chosenId && candidate.selectable,
    ) ?? null;

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (chosen) onOffer(chosen);
  }

  return (
    <form ref={ref} tabIndex={-1} className="picker" aria-label="Offer this task to a contributor" onSubmit={handleSubmit}>
      {consequence && <p className="picker__consequence">{consequence}</p>}

      <CandidateGroup
        legend={`Matches ${expertise}`}
        emptyText={`No contributor has ${expertise} expertise.`}
        candidates={groups.matching}
        lateSuggestion={task.lateSuggestion}
        holderStatus={holderStatus}
        chosenId={chosenId}
        onChoose={setChosenId}
      />
      <CandidateGroup
        legend="Outside this task's expertise"
        emptyText="Every contributor matches this task's expertise."
        candidates={groups.outside}
        lateSuggestion={task.lateSuggestion}
        holderStatus={holderStatus}
        chosenId={chosenId}
        onChoose={setChosenId}
      />

      {chosen && !chosen.matchesExpertise && (
        <p className="picker__override">
          {chosen.name} does not have {expertise} expertise. Offering anyway is an operator
          override, and is recorded as one.
        </p>
      )}

      <div className="button-row">
        <button type="submit" className="button button--primary" disabled={!chosen || isRunning}>
          {chosen ? `Offer to ${chosen.name}` : 'Choose a contributor'}
        </button>
        <button type="button" className="button" onClick={onBack}>
          Back
        </button>
      </div>
    </form>
  );
}

interface CandidateGroupProps {
  legend: string;
  emptyText: string;
  candidates: readonly AssignCandidate[];
  lateSuggestion: LateSuggestion | null;
  /** Whether the task's current holder has been offered it or has accepted it. */
  holderStatus: CurrentAssignmentSummary['status'] | null;
  chosenId: Id | null;
  onChoose: (contributorId: Id) => void;
}

function CandidateGroup(props: CandidateGroupProps) {
  const { legend, emptyText, candidates, lateSuggestion, holderStatus, chosenId, onChoose } = props;

  return (
    <fieldset className="picker__group">
      <legend className="picker__legend">{legend}</legend>
      {candidates.length === 0 && <p className="picker__empty">{emptyText}</p>}
      {candidates.map((candidate) => (
        <label
          key={candidate.contributorId}
          className={`candidate${candidate.selectable ? '' : ' candidate--blocked'}`}
        >
          <input
            type="radio"
            name="offer-to"
            className="candidate__radio"
            checked={candidate.contributorId === chosenId}
            disabled={!candidate.selectable}
            onChange={() => onChoose(candidate.contributorId)}
          />
          <span className="candidate__name">{candidate.name}</span>
          <span className="candidate__load">{candidate.activeLoad} active</span>
          <span className="candidate__facts">
            <ExpertiseTags areas={candidate.expertise} />
            {candidateFlags(candidate, lateSuggestion, holderStatus).map((flag) => (
              <span key={flag.label} className={`flag${flag.isSuggestion ? ' flag--suggestion' : ''}`}>
                {flag.label}
              </span>
            ))}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
