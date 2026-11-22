import { formatDuration } from '../../../shared/format';
import type { TaskClassification } from '../../../shared/queue';
import { ATTENTION_REASON_LABELS } from '../../../shared/types';
import type { AppConfig, Millis, TaskSummary } from '../../../shared/types';
import { toneFor } from './tone';
import type { Tone } from './tone';
import { holderName, usualWindow } from './wording';

/** What a queue row says about a task, per the table in DESIGN §8. */
export interface StatusCell {
  tone: Tone;
  text: string;
  /**
   * How far a routing request is through the engine's usual window, 0–1. Null in every
   * other situation — including overdue routing, where the system no longer has an
   * expectation to draw.
   */
  meterFraction: number | null;
}

export function describeStatusCell(
  task: TaskSummary,
  classification: TaskClassification,
  now: Millis,
  config: AppConfig,
): StatusCell {
  const tone = toneFor(task, classification);
  const plain = (text: string): StatusCell => ({ tone, text, meterFraction: null });
  const waited = classification.waitingMs;

  switch (task.status) {
    case 'routing': {
      const request = task.currentRequest;
      if (!request || waited === null) return plain('Routing, but no pending request is on record');
      if (classification.flag === 'routing_overdue') {
        return plain(
          `No answer for ${formatDuration(waited)} · usual ${usualWindow(config)} · still listening`,
        );
      }
      return {
        tone,
        text: `Routing · attempt ${request.attempt} · ${formatDuration(waited)}`,
        meterFraction: Math.min(1, waited / config.overdueAfterMs),
      };
    }

    case 'offered': {
      if (!task.currentAssignment || waited === null) {
        return plain('Offered, but no open offer is on record');
      }
      const name = holderName(task);
      if (classification.flag === 'offeree_unavailable') {
        return plain(`Offered to ${name} · now unavailable`);
      }
      if (classification.flag === 'offer_unanswered') {
        return plain(`No response from ${name} for ${formatDuration(waited)}`);
      }
      return plain(`Offered to ${name} · waiting ${formatDuration(waited)}`);
    }

    case 'assigned': {
      const assignment = task.currentAssignment;
      if (!assignment) return plain('Assigned');
      // An accepted assignment always has a response time; the offer time is the
      // closest honest stand-in if it is ever missing.
      const acceptedAt = assignment.respondedAt ?? assignment.createdAt;
      return plain(
        `Assigned to ${assignment.contributorName} · accepted ${formatDuration(now - acceptedAt)} ago`,
      );
    }

    case 'needs_attention':
      return plain(task.attentionDetail ?? attentionHeadline(task));

    case 'completed':
      return plain(`Completed ${formatDuration(now - task.updatedAt)} ago`);

    case 'cancelled':
      return plain(`Cancelled ${formatDuration(now - task.updatedAt)} ago`);
  }
}

/** The short name of why a task needs attention, for when the server sent no detail line. */
export function attentionHeadline(task: TaskSummary): string {
  return task.attentionReason ? ATTENTION_REASON_LABELS[task.attentionReason] : 'Needs a decision';
}
