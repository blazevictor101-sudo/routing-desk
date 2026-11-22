import { describe, expect, it } from 'vitest';
import { formatDuration, formatWindow, taskRef } from './format';
import { buildQueue, classifyTask } from './queue';
import type { AppConfig, TaskSummary } from './types';

const config: AppConfig = {
  overdueAfterMs: 20_000,
  offerQuietAfterMs: 120_000,
  engine: { usualMinMs: 5_000, usualMaxMs: 20_000, hangRate: 0.2 },
};

const NOW = 1_000_000_000;

function task(overrides: Partial<TaskSummary> & Pick<TaskSummary, 'id' | 'status'>): TaskSummary {
  return {
    title: `Task ${overrides.id}`,
    description: '',
    expertise: 'banking',
    priority: 'normal',
    attentionReason: null,
    attentionDetail: null,
    version: 1,
    createdAt: NOW - 60_000,
    updatedAt: NOW - 60_000,
    routingAttempts: 1,
    currentRequest: null,
    currentAssignment: null,
    ...overrides,
  };
}

function routing(id: number, pendingMs: number, extra: Partial<TaskSummary> = {}): TaskSummary {
  return task({
    id,
    status: 'routing',
    currentRequest: {
      id: id * 10,
      attempt: 1,
      startedAt: NOW - pendingMs,
      candidateCount: 3,
      scenario: 'realistic',
    },
    ...extra,
  });
}

function offered(
  id: number,
  waitingMs: number,
  contributorAvailable = true,
  extra: Partial<TaskSummary> = {},
): TaskSummary {
  return task({
    id,
    status: 'offered',
    currentAssignment: {
      id: id * 10,
      contributorId: 1,
      contributorName: 'Priya Raman',
      contributorAvailable,
      status: 'offered',
      source: 'engine',
      createdAt: NOW - waitingMs,
      respondedAt: null,
    },
    ...extra,
  });
}

describe('classifyTask', () => {
  it('keeps a request inside the usual window in flight', () => {
    expect(classifyTask(routing(1, 14_000), NOW, config)).toEqual({
      section: 'in_flight',
      flag: null,
      waitingMs: 14_000,
    });
  });

  it('does not flag a request at exactly the top of the window', () => {
    expect(classifyTask(routing(1, 20_000), NOW, config).section).toBe('in_flight');
  });

  it('pulls an overdue request into attention without changing what it is', () => {
    expect(classifyTask(routing(1, 42_000), NOW, config)).toEqual({
      section: 'attention',
      flag: 'routing_overdue',
      waitingMs: 42_000,
    });
  });

  it('keeps a fresh offer in flight', () => {
    expect(classifyTask(offered(1, 31_000), NOW, config)).toEqual({
      section: 'in_flight',
      flag: null,
      waitingMs: 31_000,
    });
  });

  it('flags an offer nobody has answered', () => {
    expect(classifyTask(offered(1, 730_000), NOW, config)).toEqual({
      section: 'attention',
      flag: 'offer_unanswered',
      waitingMs: 730_000,
    });
  });

  it('flags an offer to someone now unavailable, however fresh', () => {
    expect(classifyTask(offered(1, 5_000, false), NOW, config).flag).toBe('offeree_unavailable');
  });

  it('puts needs_attention, assigned and terminal tasks where they belong', () => {
    expect(classifyTask(task({ id: 1, status: 'needs_attention' }), NOW, config)).toMatchObject({
      section: 'attention',
      flag: 'needs_decision',
    });
    expect(classifyTask(task({ id: 2, status: 'assigned' }), NOW, config).section).toBe('assigned');
    expect(classifyTask(task({ id: 3, status: 'completed' }), NOW, config).section).toBe('closed');
    expect(classifyTask(task({ id: 4, status: 'cancelled' }), NOW, config).section).toBe('closed');
  });

  it('surfaces a routing task with no pending request rather than hiding it', () => {
    expect(classifyTask(task({ id: 1, status: 'routing' }), NOW, config).section).toBe('attention');
  });
});

describe('buildQueue', () => {
  it('orders attention by priority, then oldest task — not by time in state', () => {
    const queue = buildQueue(
      [
        // Retried recently, so its request is young, but the task itself is the oldest.
        routing(1, 25_000, { priority: 'high', createdAt: NOW - 600_000 }),
        routing(2, 90_000, { priority: 'high', createdAt: NOW - 100_000 }),
        task({ id: 3, status: 'needs_attention', priority: 'normal', createdAt: NOW - 900_000 }),
        task({ id: 4, status: 'needs_attention', priority: 'low', createdAt: NOW - 950_000 }),
      ],
      NOW,
      config,
    );
    expect(queue.attention.map((entry) => entry.task.id)).toEqual([1, 2, 3, 4]);
  });

  it('splits tasks across sections and orders closed work newest first', () => {
    const queue = buildQueue(
      [
        routing(1, 5_000),
        offered(2, 10_000),
        task({ id: 3, status: 'assigned' }),
        task({ id: 4, status: 'completed', updatedAt: NOW - 50_000 }),
        task({ id: 5, status: 'cancelled', updatedAt: NOW - 10_000 }),
        routing(6, 60_000),
      ],
      NOW,
      config,
    );
    expect(queue.in_flight.map((entry) => entry.task.id)).toEqual([1, 2]);
    expect(queue.assigned.map((entry) => entry.task.id)).toEqual([3]);
    expect(queue.closed.map((entry) => entry.task.id)).toEqual([5, 4]);
    expect(queue.attention.map((entry) => entry.task.id)).toEqual([6]);
  });
});

describe('formatting', () => {
  it('formats durations the way a row shows them', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(42_000)).toBe('0:42');
    expect(formatDuration(725_000)).toBe('12:05');
    expect(formatDuration(3_600_000)).toBe('1h');
    expect(formatDuration(2 * 3_600_000 + 4 * 60_000)).toBe('2h 4m');
    expect(formatDuration(24 * 3_600_000)).toBe('1d');
    expect(formatDuration(73 * 3_600_000)).toBe('3d 1h');
    expect(formatDuration(-5_000)).toBe('0:00');
  });

  it('formats the engine window and task references', () => {
    expect(formatWindow(5_000, 20_000)).toBe('0:05–0:20');
    expect(taskRef(12)).toBe('T-12');
  });
});
