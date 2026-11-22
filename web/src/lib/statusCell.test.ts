import { describe, expect, it } from 'vitest';
import type { TaskDetail } from '../../../shared/types';
import { rowActionFor } from './rowAction';
import { describeStatusCell } from './statusCell';
import {
  NOW,
  assignedTask,
  attentionTask,
  classify,
  config,
  offeredTask,
  routingTask,
  taskDetail,
} from './testing/fixtures';

const cellFor = (task: TaskDetail) => describeStatusCell(task, classify(task), NOW, config);
const actionFor = (task: TaskDetail) => rowActionFor(task, classify(task));

describe('describeStatusCell — the table in DESIGN §8', () => {
  it('routing, within the window: attempt, elapsed, and a meter toward the overdue line', () => {
    expect(cellFor(routingTask(14_000))).toEqual({
      tone: 'routing',
      text: 'Routing · attempt 1 · 0:14',
      meterFraction: 0.7,
    });
  });

  it('routing, overdue: elapsed against the usual window, still listening, and no meter', () => {
    expect(cellFor(routingTask(42_000))).toEqual({
      tone: 'attention',
      text: 'No answer for 0:42 · usual 0:05–0:20 · still listening',
      meterFraction: null,
    });
  });

  it('fills the meter exactly at the top of the window, where the request is not yet overdue', () => {
    expect(cellFor(routingTask(20_000))).toMatchObject({ tone: 'routing', meterFraction: 1 });
  });

  it('offered, fresh', () => {
    expect(cellFor(offeredTask(31_000))).toEqual({
      tone: 'offered',
      text: 'Offered to Priya Raman · waiting 0:31',
      meterFraction: null,
    });
  });

  it('offered, unanswered', () => {
    expect(cellFor(offeredTask(730_000))).toMatchObject({
      tone: 'attention',
      text: 'No response from Priya Raman for 12:10',
    });
  });

  it('offered to someone who has since been marked unavailable', () => {
    expect(cellFor(offeredTask(5_000, { contributorAvailable: false }))).toMatchObject({
      tone: 'attention',
      text: 'Offered to Priya Raman · now unavailable',
    });
  });

  it('assigned: who, and how long since they accepted', () => {
    expect(cellFor(assignedTask(2 * 3_600_000 + 4 * 60_000))).toMatchObject({
      tone: 'assigned',
      text: 'Assigned to Priya Raman · accepted 2h 4m ago',
    });
  });

  it("needs attention: the server's own detail line", () => {
    const detail = 'Declined by Sofia Lindqvist — "At capacity until Thursday"';
    expect(cellFor(attentionTask('declined', detail))).toMatchObject({
      tone: 'attention',
      text: detail,
    });
  });

  it('needs attention with no detail falls back to the name of the reason', () => {
    const task = attentionTask('no_match', '', { attentionDetail: null });
    expect(cellFor(task).text).toBe('The engine found no match');
  });

  it('closed tasks say how long ago, in neutral', () => {
    const closed = { attentionReason: null, attentionDetail: null, updatedAt: NOW - 600_000 };
    expect(cellFor(taskDetail({ ...closed, status: 'completed' }))).toMatchObject({
      tone: 'neutral',
      text: 'Completed 10:00 ago',
    });
    expect(cellFor(taskDetail({ ...closed, status: 'cancelled' })).text).toBe('Cancelled 10:00 ago');
  });

  it('says so when a routing task has no pending request, instead of inventing a timer', () => {
    const task = routingTask(1_000, { currentRequest: null });
    expect(cellFor(task)).toMatchObject({ tone: 'attention', meterFraction: null });
    expect(cellFor(task).text).toContain('no pending request');
  });
});

describe('rowActionFor', () => {
  it('gives no action to rows outside the attention section', () => {
    expect(actionFor(routingTask(14_000))).toBeNull();
    expect(actionFor(offeredTask(31_000))).toBeNull();
    expect(actionFor(assignedTask(60_000))).toBeNull();
    expect(actionFor(taskDetail({ status: 'completed', attentionReason: null }))).toBeNull();
  });

  it('offers a one-click retry on an overdue request', () => {
    expect(actionFor(routingTask(42_000))).toEqual({ kind: 'retry', label: 'Retry routing' });
  });

  it('only reviews a flagged offer: withdrawing it is never a row click', () => {
    expect(actionFor(offeredTask(730_000))).toEqual({ kind: 'review', label: 'Review' });
  });

  it('retries a task that needs a decision, unless nobody is left to route to', () => {
    expect(actionFor(attentionTask('declined', 'Declined by Sofia Lindqvist'))).toEqual({
      kind: 'retry',
      label: 'Retry routing',
    });
    expect(actionFor(attentionTask('no_candidates', 'No one left to route to'))).toEqual({
      kind: 'offer',
      label: 'Offer to…',
    });
  });
});
