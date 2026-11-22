import { formatDuration } from '../../../shared/format';
import type { TaskClassification } from '../../../shared/queue';
import type {
  AppConfig,
  AttentionReason,
  LateSuggestion,
  Millis,
  TaskDetail,
} from '../../../shared/types';
import { attentionHeadline } from './statusCell';
import { describeDisplacement } from './taskActions';
import { toneFor } from './tone';
import type { Tone } from './tone';
import { countOf, holderName, oddsOf, usualWindow } from './wording';

/** What the drawer's Now block says: what is happening, and what it means. */
export interface NowCopy {
  tone: Tone;
  headline: string;
  /** The explanation, one short paragraph per entry. */
  paragraphs: string[];
  /**
   * Why the task was pulled into the attention queue when elapsed time or an
   * availability change did it — the offer itself is unchanged, so this is a separate line.
   */
  flagNote: string | null;
  /** What a retry will and will not do. Only when the task needs a decision. */
  guidance: string | null;
}

/**
 * What a retry would do for a task that needs a decision, read from who a re-route would
 * go to right now. Fixed sentences per reason go wrong as soon as the roster moves:
 * "the same candidates" may be different people, and "mark a contributor available" is
 * no help when nobody is out for that reason.
 */
export function attentionGuidance(task: TaskDetail): string | null {
  const reason: AttentionReason | null = task.attentionReason;
  if (reason === null) return null;
  const { eligible, excluded } = task.routeCandidates;

  if (eligible.length === 0) {
    // For no_candidates the headline has already said that there is no one to route to.
    const noOne = reason === 'no_candidates' ? '' : 'A retry would have no one to go to. ';
    const someoneUnavailable = excluded.some((entry) => entry.reason === 'unavailable');
    return someoneUnavailable
      ? `${noOne}Offer it to someone directly, or mark a contributor available and retry.`
      : `${noOne}Offer it to someone directly.`;
  }

  const goesTo = `it would go to ${countOf(eligible.length, 'candidate')} now`;
  switch (reason) {
    case 'declined':
    case 'assignment_failed':
      return `Retrying will not offer it to the same person again: ${goesTo}.`;
    case 'no_match':
    case 'stale_match':
    case 'no_candidates':
      return `Retrying sends a new request: ${goesTo}.`;
  }
}

/**
 * The server's detail line for some reasons begins with the reason itself
 * ("No one left to route to: Hannah Weiss (unavailable)"), which is right for a queue
 * row but repeats the headline here. Only a detail that restates the headline and then
 * a separator is trimmed; a sentence that merely starts with the same words is left whole.
 */
function withoutRepeatedHeadline(detail: string, headline: string): string | null {
  if (!detail.toLowerCase().startsWith(headline.toLowerCase())) return detail;
  const rest = detail.slice(headline.length);
  if (rest !== '' && !/^\s*[:—–.]/.test(rest)) return detail;
  const remainder = rest.replace(/^[\s:—–.]+/, '');
  return remainder === '' ? null : remainder;
}

export function describeNow(
  task: TaskDetail,
  classification: TaskClassification,
  now: Millis,
  config: AppConfig,
): NowCopy {
  const tone = toneFor(task, classification);
  const waited = classification.waitingMs;
  const copy = (headline: string, paragraphs: string[]): NowCopy => ({
    tone,
    headline,
    paragraphs,
    flagNote: null,
    guidance: null,
  });

  switch (task.status) {
    case 'routing': {
      const request = task.currentRequest;
      if (!request || waited === null) {
        return copy('Routing, but no pending request is on record', [
          'Nothing is waiting on the engine for this task. Retry routing to send a new request.',
        ]);
      }
      const elapsed = formatDuration(waited);
      const usual = usualWindow(config);

      if (classification.flag === 'routing_overdue') {
        const { hangRate } = config.engine;
        const neverAnswer = hangRate > 0 ? `, and ${oddsOf(hangRate)} requests never answer` : '';
        return copy(`No answer from the routing engine for ${elapsed}`, [
          `The engine usually answers within ${usual}${neverAnswer}. Nothing distinguishes a slow request from a dead one.`,
          'This request is still live: if it answers, the result will be applied. If you retry or offer the task yourself, a late answer will be recorded but not applied.',
        ]);
      }

      return copy('Waiting for the routing engine', [
        `Attempt ${request.attempt} was sent ${elapsed} ago to ${countOf(request.candidateCount, 'candidate')}. The engine usually answers within ${usual}.`,
      ]);
    }

    case 'offered': {
      const assignment = task.currentAssignment;
      if (!assignment || waited === null) {
        return copy('Offered, but no open offer is on record', [
          'Nobody is being waited on for this task. Re-route it or offer it to someone.',
        ]);
      }
      const name = assignment.contributorName;
      const offeredBy = assignment.source === 'engine' ? 'by the routing engine' : 'by an operator';
      const elapsed = formatDuration(waited);
      return {
        ...copy(`Waiting for ${name} to respond`, [
          `Offered ${offeredBy} ${elapsed} ago. Offers do not expire.`,
        ]),
        flagNote: offerFlagNote(classification, name, elapsed),
      };
    }

    case 'assigned': {
      const assignment = task.currentAssignment;
      if (!assignment) return copy('Assigned', ['Routing is complete.']);
      const acceptedAt = assignment.respondedAt ?? assignment.createdAt;
      return copy(`Assigned to ${holderName(task)}`, [
        `Accepted ${formatDuration(now - acceptedAt)} ago. Routing is complete.`,
      ]);
    }

    case 'needs_attention': {
      const headline = attentionHeadline(task);
      const detail = task.attentionDetail
        ? withoutRepeatedHeadline(task.attentionDetail, headline)
        : null;
      return { ...copy(headline, detail ? [detail] : []), guidance: attentionGuidance(task) };
    }

    case 'completed': {
      const finished = task.assignments.find((assignment) => assignment.status === 'completed');
      const ago = formatDuration(now - task.updatedAt);
      return copy('Completed', [
        finished
          ? `${finished.contributorName}'s work was marked completed ${ago} ago.`
          : `Marked completed ${ago} ago.`,
      ]);
    }

    case 'cancelled':
      return copy('Cancelled', [
        `Cancelled by an operator ${formatDuration(now - task.updatedAt)} ago.`,
      ]);
  }
}

/**
 * The engine's late pick, for as long as taking it is a one-click decision. Once
 * someone has accepted the task, offering it elsewhere takes work away from them and
 * goes through Reassign and its confirmation instead.
 */
export function actionableLateSuggestion(task: TaskDetail): LateSuggestion | null {
  const stillOpen =
    task.status === 'routing' || task.status === 'offered' || task.status === 'needs_attention';
  return stillOpen ? task.lateSuggestion : null;
}

/** The one-click offer to the engine's late pick, with what taking it would undo. */
export interface LateOffer {
  suggestion: LateSuggestion;
  /**
   * One click sends the offer with no picker and no confirmation in between, so what it
   * takes away — an open offer to someone else, a pending attempt — is said beside it.
   */
  displacement: string | null;
}

export function describeLateOffer(task: TaskDetail): LateOffer | null {
  const suggestion = actionableLateSuggestion(task);
  return suggestion ? { suggestion, displacement: describeDisplacement(task) } : null;
}

function offerFlagNote(
  classification: TaskClassification,
  name: string,
  elapsed: string,
): string | null {
  if (classification.flag === 'offeree_unavailable') {
    return `${name} has since been marked unavailable.`;
  }
  if (classification.flag === 'offer_unanswered') return `No response for ${elapsed}.`;
  return null;
}
