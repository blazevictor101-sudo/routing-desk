/**
 * Builders for the tasks the copy helpers are tested against. Test support only:
 * nothing in the app imports this file.
 */
import { classifyTask } from '../../../../shared/queue';
import type { TaskClassification } from '../../../../shared/queue';
import type {
  AppConfig,
  AssignCandidate,
  AttentionReason,
  CurrentAssignmentSummary,
  TaskDetail,
} from '../../../../shared/types';

export const NOW = 1_700_000_000_000;

export const config: AppConfig = {
  overdueAfterMs: 20_000,
  offerQuietAfterMs: 120_000,
  engine: { usualMinMs: 5_000, usualMaxMs: 20_000, hangRate: 0.2 },
};

export function classify(task: TaskDetail): TaskClassification {
  return classifyTask(task, NOW, config);
}

/** A task with no request and no assignment; the builders below put it in a real state. */
export function taskDetail(overrides: Partial<TaskDetail> = {}): TaskDetail {
  return {
    id: 12,
    title: 'Reconcile Q3 vendor payments',
    description: '',
    expertise: 'corporate_finance',
    priority: 'normal',
    status: 'needs_attention',
    attentionReason: 'no_match',
    attentionDetail: 'The engine found no match among 3 candidates',
    version: 4,
    createdAt: NOW - 3_600_000,
    updatedAt: NOW - 60_000,
    routingAttempts: 1,
    currentRequest: null,
    currentAssignment: null,
    requests: [],
    assignments: [],
    events: [],
    assignCandidates: [],
    routeCandidates: { eligible: [], excluded: [] },
    lateSuggestion: null,
    ...overrides,
  };
}

/** Waiting on the engine, with the pending request sent `pendingMs` ago. */
export function routingTask(pendingMs: number, overrides: Partial<TaskDetail> = {}): TaskDetail {
  return taskDetail({
    status: 'routing',
    attentionReason: null,
    attentionDetail: null,
    currentRequest: {
      id: 31,
      attempt: 1,
      startedAt: NOW - pendingMs,
      candidateCount: 3,
      scenario: 'realistic',
    },
    ...overrides,
  });
}

/** Offered to Priya Raman `waitingMs` ago and not yet answered. */
export function offeredTask(
  waitingMs: number,
  offer: Partial<Pick<CurrentAssignmentSummary, 'contributorAvailable' | 'source'>> = {},
  overrides: Partial<TaskDetail> = {},
): TaskDetail {
  return taskDetail({
    status: 'offered',
    attentionReason: null,
    attentionDetail: null,
    currentAssignment: {
      id: 51,
      contributorId: 1,
      contributorName: 'Priya Raman',
      contributorAvailable: true,
      status: 'offered',
      source: 'engine',
      createdAt: NOW - waitingMs,
      respondedAt: null,
      ...offer,
    },
    ...overrides,
  });
}

/** Accepted by Priya Raman `acceptedMsAgo` ago. */
export function assignedTask(acceptedMsAgo: number, overrides: Partial<TaskDetail> = {}): TaskDetail {
  return taskDetail({
    status: 'assigned',
    attentionReason: null,
    attentionDetail: null,
    currentAssignment: {
      id: 51,
      contributorId: 1,
      contributorName: 'Priya Raman',
      contributorAvailable: true,
      status: 'accepted',
      source: 'engine',
      createdAt: NOW - acceptedMsAgo - 30_000,
      respondedAt: NOW - acceptedMsAgo,
    },
    ...overrides,
  });
}

export function attentionTask(
  reason: AttentionReason,
  detail: string,
  overrides: Partial<TaskDetail> = {},
): TaskDetail {
  return taskDetail({
    status: 'needs_attention',
    attentionReason: reason,
    attentionDetail: detail,
    ...overrides,
  });
}

/** Two contributors nobody has tried yet, as `routeCandidates.eligible`. */
export const twoEligible: TaskDetail['routeCandidates'] = {
  eligible: [
    { contributorId: 2, name: 'Lee Okafor', activeLoad: 0 },
    { contributorId: 3, name: 'Sofia Lindqvist', activeLoad: 1 },
  ],
  excluded: [],
};

export function assignCandidate(overrides: Partial<AssignCandidate> = {}): AssignCandidate {
  return {
    contributorId: 2,
    name: 'Lee Okafor',
    expertise: ['corporate_finance'],
    available: true,
    activeLoad: 0,
    matchesExpertise: true,
    isCurrentAssignee: false,
    priorOutcome: null,
    selectable: true,
    ...overrides,
  };
}
