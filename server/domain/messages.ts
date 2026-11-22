/**
 * Every sentence the server writes for an operator to read: event messages (R6) and the
 * one-line `attentionDetail` of a task that needs a decision.
 *
 * They live in one module so the wording can be reviewed in one place, and they are pure
 * functions of facts the caller already has — nothing here reads the database.
 *
 * Event messages are complete sentences that carry the why as well as the what.
 * Attention details are single lines without a full stop, shown inside a queue row.
 */
import { formatDuration, formatWindow } from '../../shared/format';
import {
  ATTENTION_REASON_LABELS,
  EXCLUSION_REASON_LABELS,
  EXPERTISE_LABELS,
  PRIORITY_LABELS,
} from '../../shared/types';
import type {
  CandidateSnapshot,
  ExclusionSnapshot,
  Expertise,
  Priority,
  RequestStatus,
  RequestTrigger,
  RosterSummary,
} from '../../shared/types';
import { APP_CONFIG } from '../config';
import type { ActiveAssignmentStatus } from '../db/vocabulary';

const USUAL_WINDOW = formatWindow(APP_CONFIG.engine.usualMinMs, APP_CONFIG.engine.usualMaxMs);

function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** `Tomás Herrera (declined earlier), Hannah Weiss (unavailable)` */
function listExcluded(excluded: readonly ExclusionSnapshot[]): string {
  return excluded
    .map((entry) => `${entry.name} (${EXCLUSION_REASON_LABELS[entry.reason]})`)
    .join(', ');
}

// ---------------------------------------------------------------------------
// Creating and starting to route
// ---------------------------------------------------------------------------

export function taskCreated(expertise: Expertise, priority: Priority): string {
  return `Task created: ${EXPERTISE_LABELS[expertise]}, ${PRIORITY_LABELS[priority].toLowerCase()} priority.`;
}

export function routingStarted(request: {
  attempt: number;
  trigger: RequestTrigger;
  candidates: readonly CandidateSnapshot[];
  excluded: readonly ExclusionSnapshot[];
}): string {
  const count = countOf(request.candidates.length, 'candidate');
  const names = request.candidates.map((candidate) => candidate.name).join(', ');
  const opening =
    request.trigger === 'restart_reissue'
      ? `Attempt ${request.attempt} re-issued after a server restart, with ${count}: ${names}.`
      : `Attempt ${request.attempt} sent to the routing engine with ${count}: ${names}.`;
  return request.excluded.length === 0
    ? opening
    : `${opening} Left out: ${listExcluded(request.excluded)}.`;
}

export function routingSkipped(
  expertise: Expertise,
  excluded: readonly ExclusionSnapshot[],
): string {
  return excluded.length === 0
    ? `Not sent to the routing engine: no contributor has ${EXPERTISE_LABELS[expertise]} expertise.`
    : `Not sent to the routing engine: no one is eligible. Left out: ${listExcluded(excluded)}.`;
}

export function noCandidatesDetail(
  expertise: Expertise,
  excluded: readonly ExclusionSnapshot[],
): string {
  return excluded.length === 0
    ? `No contributor has ${EXPERTISE_LABELS[expertise]} expertise`
    : `${ATTENTION_REASON_LABELS.no_candidates}: ${listExcluded(excluded)}`;
}

/**
 * For a task that stopped with nobody to route to, once someone has become eligible. It
 * says both halves: why the task is still waiting, and that a re-route would now work.
 */
export function eligibleNowDetail(eligible: readonly CandidateSnapshot[]): string {
  const names = eligible.map((candidate) => candidate.name).join(', ');
  return `No one was eligible when routing was last tried. Eligible now: ${names}.`;
}

// ---------------------------------------------------------------------------
// The engine answering
// ---------------------------------------------------------------------------

export function routingMatched(attempt: number, pendingMs: number, selectedName: string): string {
  return `Attempt ${attempt} answered after ${formatDuration(pendingMs)}: selected ${selectedName}. Offer sent.`;
}

export function routingNoMatch(attempt: number, pendingMs: number, candidateCount: number): string {
  return `Attempt ${attempt} answered after ${formatDuration(pendingMs)}: no match among ${countOf(candidateCount, 'candidate')}.`;
}

export function noMatchDetail(attempt: number, candidateCount: number): string {
  return `Attempt ${attempt}: the engine found no match among ${countOf(candidateCount, 'candidate')}`;
}

/** Why a match could not be applied when it arrived. */
export type StaleMatchProblem = 'unavailable' | 'lacks_expertise' | 'not_a_candidate';

/** Reads on after the pick's name and a comma. `expertise` is the task's. */
function staleMatchClause(problem: StaleMatchProblem, expertise: Expertise): string {
  switch (problem) {
    case 'unavailable':
      return 'who was marked unavailable while routing was pending';
    case 'lacks_expertise':
      return `whose ${EXPERTISE_LABELS[expertise]} expertise was removed while routing was pending`;
    case 'not_a_candidate':
      return 'who was not among the candidates it was sent';
  }
}

export function routingStaleMatch(
  attempt: number,
  pendingMs: number,
  selectedName: string,
  problem: StaleMatchProblem,
  expertise: Expertise,
): string {
  return `Attempt ${attempt} answered after ${formatDuration(pendingMs)} and selected ${selectedName}, ${staleMatchClause(problem, expertise)}. Not applied.`;
}

export function staleMatchDetail(
  attempt: number,
  selectedName: string,
  problem: StaleMatchProblem,
  expertise: Expertise,
): string {
  return `Attempt ${attempt}: the engine picked ${selectedName}, ${staleMatchClause(problem, expertise)}`;
}

const NO_LONGER_LIVE_BECAUSE: Record<Exclude<RequestStatus, 'pending'>, string> = {
  superseded: 'it was superseded',
  lost: 'it was marked lost',
  // A second answer for a request that had already been answered while live.
  applied: 'it had already answered',
  rejected_stale: 'it had already answered',
};

/** @param suggestedName null when the late answer was "no match". */
export function routingLateResult(
  attempt: number,
  lateByMs: number,
  closedAs: Exclude<RequestStatus, 'pending'>,
  suggestedName: string | null,
): string {
  const answer = suggestedName === null ? 'no match' : `suggested ${suggestedName}`;
  return `Attempt ${attempt} answered ${formatDuration(lateByMs)} after ${NO_LONGER_LIVE_BECAUSE[closedAs]}: ${answer}. Ignored — the task had already moved on.`;
}

export function routingLost(attempt: number, pendingMs: number): string {
  return `Attempt ${attempt} was in flight when the server restarted and can never be answered. Marked lost after ${formatDuration(pendingMs)}.`;
}

// ---------------------------------------------------------------------------
// Operator commands
// ---------------------------------------------------------------------------

/**
 * What an operator command had to close before it could act. A task is waiting on at
 * most one thing, so there are exactly these four cases — and the command's own message
 * says which, rather than a separate "superseded" or "withdrawn" event.
 */
export type ClosedWork =
  | { kind: 'pending_request'; attempt: number; pendingMs: number }
  | { kind: 'open_offer'; contributorName: string }
  | { kind: 'accepted_assignment'; contributorName: string }
  | { kind: 'nothing' };

export function taskRerouted(closed: ClosedWork): string {
  switch (closed.kind) {
    case 'pending_request':
      return `Retried by operator after ${formatDuration(closed.pendingMs)} with no answer (usual ${USUAL_WINDOW}). Attempt ${closed.attempt} left outstanding.`;
    case 'open_offer':
      return `Operator withdrew the offer to ${closed.contributorName} and sent the task back to routing.`;
    case 'accepted_assignment':
      return `Operator took the task back from ${closed.contributorName} and sent it back to routing.`;
    case 'nothing':
      return 'Operator sent the task back to routing.';
  }
}

function manualOfferSentence(closed: ClosedWork, offeredTo: string): string {
  switch (closed.kind) {
    case 'pending_request':
      return `Operator offered the task to ${offeredTo} while attempt ${closed.attempt} was still pending (${formatDuration(closed.pendingMs)}; usual ${USUAL_WINDOW}). Attempt ${closed.attempt} left outstanding.`;
    case 'open_offer':
      return `Operator withdrew the offer to ${closed.contributorName} and offered the task to ${offeredTo}.`;
    case 'accepted_assignment':
      return `Operator took the task back from ${closed.contributorName} and offered it to ${offeredTo}.`;
    case 'nothing':
      return `Operator offered the task to ${offeredTo}.`;
  }
}

export function taskOfferedManually(
  closed: ClosedWork,
  offeredTo: { name: string; expertiseOverride: boolean; declinedEarlier: boolean },
): string {
  const sentences = [manualOfferSentence(closed, offeredTo.name)];
  if (offeredTo.expertiseOverride) {
    sentences.push(`${offeredTo.name} is outside this task's expertise (operator override).`);
  }
  if (offeredTo.declinedEarlier) {
    sentences.push(`${offeredTo.name} declined this task earlier.`);
  }
  return sentences.join(' ');
}

export function taskCancelled(closed: ClosedWork): string {
  switch (closed.kind) {
    case 'pending_request':
      return `Cancelled by operator. Attempt ${closed.attempt} left outstanding.`;
    case 'open_offer':
      return `Cancelled by operator. Offer to ${closed.contributorName} withdrawn.`;
    case 'accepted_assignment':
      return `Cancelled by operator. ${closed.contributorName}'s assignment withdrawn.`;
    case 'nothing':
      return 'Cancelled by operator.';
  }
}

export function taskCompleted(): string {
  return 'Marked completed by operator.';
}

export function availabilityChanged(name: string, available: boolean, activeLoad: number): string {
  if (available) return `${name} marked available.`;
  if (activeLoad === 0) return `${name} marked unavailable.`;
  const verb = activeLoad === 1 ? 'is' : 'are';
  return `${name} marked unavailable. Their ${countOf(activeLoad, 'active assignment')} ${verb} not affected.`;
}

function listAreas(areas: readonly Expertise[]): string {
  return areas.map((area) => EXPERTISE_LABELS[area]).join(', ');
}

/** `Priya Raman's expertise changed: added Banking; removed Financial planning. Existing …` */
export function expertiseChanged(
  name: string,
  added: readonly Expertise[],
  removed: readonly Expertise[],
): string {
  const parts: string[] = [];
  if (added.length > 0) parts.push(`added ${listAreas(added)}`);
  if (removed.length > 0) parts.push(`removed ${listAreas(removed)}`);
  // Said every time, not only when they hold work: it is the rule the operator is relying on.
  return `${name}'s expertise changed: ${parts.join('; ')}. Existing assignments are not affected.`;
}

export function contributorAdded(
  name: string,
  expertise: readonly Expertise[],
  available: boolean,
): string {
  const sentence = `${name} added to the roster: ${listAreas(expertise)}.`;
  return available ? sentence : `${sentence} Marked unavailable.`;
}

export function contributorRenamed(from: string, to: string): string {
  return `${from} renamed to ${to}.`;
}

/** The one line that ties an upload's per-contributor events together. */
export function rosterImported(summary: RosterSummary): string {
  return `Roster imported from a CSV file: ${summary.added} added, ${summary.changed} changed, ${summary.markedUnavailable} marked unavailable, ${summary.unchanged} unchanged.`;
}

// ---------------------------------------------------------------------------
// The contributor responding
// ---------------------------------------------------------------------------

/** Ends a sentence with the reason that was given, or says that none was. */
function withReason(sentence: string, reason: string | null): string {
  return reason === null ? `${sentence} (no reason given).` : `${sentence}: "${reason}".`;
}

function reasonForDetail(reason: string | null): string {
  return reason === null ? 'no reason given' : `"${reason}"`;
}

export function assignmentAccepted(name: string, waitedMs: number): string {
  return `${name} accepted after ${formatDuration(waitedMs)}. Routing is complete.`;
}

export function assignmentDeclined(name: string, waitedMs: number, reason: string | null): string {
  return withReason(`${name} declined after ${formatDuration(waitedMs)}`, reason);
}

export function declinedDetail(name: string, reason: string | null): string {
  return `Declined by ${name} — ${reasonForDetail(reason)}`;
}

/** @param phase whether the assignment was still only offered, or already accepted. */
export function assignmentFailed(
  name: string,
  phase: ActiveAssignmentStatus,
  waitedMs: number,
  reason: string | null,
): string {
  return phase === 'offered'
    ? withReason(`Offer to ${name} failed after ${formatDuration(waitedMs)}`, reason)
    : withReason(`Assignment to ${name} failed before work began`, reason);
}

export function assignmentFailedDetail(
  name: string,
  phase: ActiveAssignmentStatus,
  reason: string | null,
): string {
  const what = phase === 'offered' ? 'Offer' : 'Assignment';
  return `${what} to ${name} failed — ${reasonForDetail(reason)}`;
}
