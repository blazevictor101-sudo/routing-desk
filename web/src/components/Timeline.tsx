import { EXCLUSION_REASON_LABELS } from '../../../shared/types';
import type {
  CandidateSnapshot,
  ExclusionSnapshot,
  Millis,
  RoutingRequestView,
  TaskEventView,
} from '../../../shared/types';
import { formatEventTime, formatFullDateTime } from '../lib/time';
import { ACTOR_LABELS, excludedWhenSkipped, isLateResult, requestBehind } from '../lib/timeline';
import { countOf } from '../lib/wording';

interface TimelineProps {
  /** Oldest first. */
  events: readonly TaskEventView[];
  requests: readonly RoutingRequestView[];
  now: Millis;
}

/**
 * The single rendering of a task's history. Messages are the server's own complete
 * sentences, shown as written; this only adds who and when, and the routing snapshot
 * behind a "routing started" entry.
 */
export function Timeline({ events, requests, now }: TimelineProps) {
  return (
    <section className="block" aria-labelledby="timeline-heading">
      <h3 id="timeline-heading" className="block__label">
        Timeline
      </h3>
      {events.length === 0 && (
        <p className="block__empty">Nothing has been recorded for this task yet.</p>
      )}
      {events.length > 0 && (
        <ol className="timeline">
          {events.map((event) => (
            <TimelineEntry
              key={event.id}
              event={event}
              request={requestBehind(event, requests)}
              now={now}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

interface TimelineEntryProps {
  event: TaskEventView;
  /** The request a "routing started" entry is about; null for every other entry. */
  request: RoutingRequestView | null;
  now: Millis;
}

function TimelineEntry({ event, request, now }: TimelineEntryProps) {
  const late = isLateResult(event);
  const leftOutWhenSkipped = excludedWhenSkipped(event);

  return (
    <li className={`timeline__entry${late ? ' timeline__entry--late' : ''}`}>
      <p className="timeline__meta">
        <time dateTime={new Date(event.at).toISOString()} title={formatFullDateTime(event.at)}>
          {formatEventTime(event.at, now)}
        </time>
        <span className="timeline__actor">{ACTOR_LABELS[event.actor]}</span>
        {late && <span className="timeline__late-tag">late · recorded, not applied</span>}
      </p>
      <p className="timeline__message">{event.message}</p>

      {request && (
        <details className="timeline__snapshot">
          <summary>
            Sent to {countOf(request.candidates.length, 'candidate')} · {request.excluded.length}{' '}
            left out
          </summary>
          <CandidateList candidates={request.candidates} />
          <LeftOutList excluded={request.excluded} />
        </details>
      )}

      {leftOutWhenSkipped && <LeftOutList excluded={leftOutWhenSkipped} />}
    </li>
  );
}

function CandidateList({ candidates }: { candidates: readonly CandidateSnapshot[] }) {
  return (
    <div className="timeline__people">
      <p className="timeline__people-label">Sent to</p>
      <ul>
        {candidates.map((candidate) => (
          <li key={candidate.contributorId}>
            {candidate.name} <span className="timeline__aside">{candidate.activeLoad} active</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LeftOutList({ excluded }: { excluded: readonly ExclusionSnapshot[] }) {
  return (
    <div className="timeline__people">
      <p className="timeline__people-label">Left out</p>
      {excluded.length === 0 ? (
        <p className="timeline__aside">Nobody.</p>
      ) : (
        <ul>
          {excluded.map((person) => (
            <li key={person.contributorId}>
              {person.name}{' '}
              <span className="timeline__aside">({EXCLUSION_REASON_LABELS[person.reason]})</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
