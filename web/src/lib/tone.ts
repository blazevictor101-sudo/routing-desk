import type { TaskClassification } from '../../../shared/queue';
import type { TaskSummary } from '../../../shared/types';

/**
 * The one accent colour a task may carry. Colour means "what kind of waiting is this",
 * and nothing else — so there is exactly one tone per situation and neutral for the rest.
 */
export type Tone = 'attention' | 'routing' | 'offered' | 'assigned' | 'neutral';

export function toneFor(task: TaskSummary, classification: TaskClassification): Tone {
  // An overdue request or an unanswered offer keeps its status, but "the operator is
  // needed" outranks "what it is waiting on", so the attention section is always amber.
  if (classification.section === 'attention') return 'attention';

  switch (task.status) {
    case 'routing':
      return 'routing';
    case 'offered':
      return 'offered';
    case 'assigned':
      return 'assigned';
    case 'needs_attention':
      return 'attention';
    case 'completed':
    case 'cancelled':
      return 'neutral';
  }
}
