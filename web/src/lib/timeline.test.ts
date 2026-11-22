import { describe, expect, it } from 'vitest';
import type { RoutingRequestView, TaskEventView } from '../../../shared/types';
import { NOW } from './testing/fixtures';
import { excludedWhenSkipped, isLateResult, requestBehind } from './timeline';

function event(overrides: Partial<TaskEventView>): TaskEventView {
  return {
    id: 1,
    taskId: 12,
    taskTitle: 'Reconcile Q3 vendor payments',
    at: NOW - 60_000,
    actor: 'system',
    type: 'routing.started',
    message: 'Routing started.',
    data: null,
    requestId: null,
    assignmentId: null,
    ...overrides,
  };
}

function request(id: number): RoutingRequestView {
  return {
    id,
    taskId: 12,
    attempt: 1,
    status: 'applied',
    trigger: 'submit',
    scenario: 'realistic',
    candidates: [{ contributorId: 2, name: 'Lee Okafor', activeLoad: 0 }],
    excluded: [{ contributorId: 4, name: 'Tomás Herrera', reason: 'unavailable' }],
    startedAt: NOW - 60_000,
    returnedAt: NOW - 50_000,
    outcome: 'match',
    selectedContributorId: 2,
    selectedContributorName: 'Lee Okafor',
    closedAt: NOW - 50_000,
    closedReason: null,
  };
}

describe('requestBehind', () => {
  const requests = [request(32), request(31)];

  it('finds the request a "routing started" entry is about', () => {
    expect(requestBehind(event({ requestId: 31 }), requests)?.id).toBe(31);
  });

  it('is null for other entries, even when they carry a request id', () => {
    expect(requestBehind(event({ type: 'routing.matched', requestId: 31 }), requests)).toBeNull();
  });

  it('is null when the request is not among the ones loaded', () => {
    expect(requestBehind(event({ requestId: 99 }), requests)).toBeNull();
  });
});

describe('excludedWhenSkipped', () => {
  const skipped = (data: TaskEventView['data']) =>
    event({ type: 'routing.skipped_no_candidates', data });

  it("reads who was left out from the event's own data", () => {
    const excluded = [
      { contributorId: 4, name: 'Tomás Herrera', reason: 'previously_declined' },
      { contributorId: 6, name: 'Ines Duarte', reason: 'unavailable' },
    ];
    expect(excludedWhenSkipped(skipped({ excluded }))).toEqual(excluded);
  });

  it('drops entries that are not exclusions, instead of trusting untyped JSON', () => {
    const data = {
      excluded: [
        { contributorId: 4, name: 'Tomás Herrera', reason: 'unavailable' },
        { contributorId: '5', name: 'Wrong id type', reason: 'unavailable' },
        { contributorId: 6, name: 'Unknown reason', reason: 'on_holiday' },
        null,
      ],
    };
    expect(excludedWhenSkipped(skipped(data))).toEqual([
      { contributorId: 4, name: 'Tomás Herrera', reason: 'unavailable' },
    ]);
  });

  it('is an empty list when the data is missing or malformed', () => {
    expect(excludedWhenSkipped(skipped(null))).toEqual([]);
    expect(excludedWhenSkipped(skipped({ excluded: 'nobody' }))).toEqual([]);
  });

  it('is null for every other kind of entry', () => {
    expect(excludedWhenSkipped(event({ type: 'routing.started' }))).toBeNull();
  });
});

describe('isLateResult', () => {
  it('singles out late results from results that were applied', () => {
    expect(isLateResult(event({ type: 'routing.late_result' }))).toBe(true);
    expect(isLateResult(event({ type: 'routing.matched' }))).toBe(false);
  });
});
