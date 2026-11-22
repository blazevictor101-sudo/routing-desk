import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Id } from '../../shared/types';
import { openDatabase } from './database';
import type { Database } from './database';

/**
 * R7: the invariants are enforced by the database itself. These tests go underneath the
 * service and try to write the states it must never produce.
 */
describe('database', () => {
  let db: Database;
  let taskId: Id;
  let contributorId: Id;

  function insertPendingRequest(attempt: number): Id {
    return db.requests.insertPending({
      taskId,
      attempt,
      trigger: 'submit',
      scenario: 'realistic',
      candidates: [{ contributorId, name: 'Ada Finch', activeLoad: 0 }],
      excluded: [],
      startedAt: 1_000,
    });
  }

  function insertOffer(): Id {
    return db.assignments.insertOffered({
      taskId,
      contributorId,
      source: 'engine',
      requestId: null,
      expertiseOverride: false,
      createdAt: 1_000,
    });
  }

  beforeEach(() => {
    db = openDatabase(':memory:');
    contributorId = db.contributors.insert({
      name: 'Ada Finch',
      expertise: ['corporate_finance'],
      available: true,
    });
    taskId = db.tasks.insert({
      title: 'Reconcile the ledger',
      description: '',
      expertise: 'corporate_finance',
      priority: 'normal',
      createdAt: 1_000,
    });
  });

  afterEach(() => {
    db.close();
  });

  it('refuses a second pending request for the same task', () => {
    insertPendingRequest(1);

    expect(() => insertPendingRequest(2)).toThrow(/UNIQUE constraint failed/);
  });

  it('allows a new pending request once the previous one has been closed', () => {
    const first = insertPendingRequest(1);
    db.requests.closeIfPending(first, {
      status: 'superseded',
      closedAt: 2_000,
      closedReason: 'rerouted',
      answer: null,
    });

    expect(() => insertPendingRequest(2)).not.toThrow();
    expect(db.requests.getPending(taskId)).toMatchObject({ attempt: 2 });
  });

  it('refuses a second active assignment for the same task', () => {
    const first = insertOffer();
    expect(() => insertOffer()).toThrow(/UNIQUE constraint failed/);

    // Accepted still counts as active.
    db.assignments.markAccepted(first, 2_000);
    expect(() => insertOffer()).toThrow(/UNIQUE constraint failed/);
  });

  it('allows a new offer once the previous assignment has ended', () => {
    db.assignments.end(insertOffer(), 'withdrawn', null, 2_000);

    expect(() => insertOffer()).not.toThrow();
  });

  it('closes a request only while it is pending, and reports which case it was', () => {
    const requestId = insertPendingRequest(1);
    const closure = {
      status: 'superseded',
      closedAt: 2_000,
      closedReason: 'cancelled',
      answer: null,
    } as const;

    expect(db.requests.closeIfPending(requestId, closure)).toBe(true);
    expect(db.requests.closeIfPending(requestId, { ...closure, status: 'lost' })).toBe(false);
    expect(db.requests.get(requestId)).toMatchObject({ status: 'superseded', closedAt: 2_000 });
  });

  it('refuses an attention reason on a task that does not need attention, and the reverse', () => {
    expect(() =>
      db.tasks.applyTransition(taskId, {
        status: 'offered',
        attentionReason: 'declined',
        attentionDetail: 'Declined',
        at: 2_000,
      }),
    ).toThrow(/CHECK constraint failed/);
    expect(() =>
      db.tasks.applyTransition(taskId, {
        status: 'needs_attention',
        attentionReason: null,
        attentionDetail: null,
        at: 2_000,
      }),
    ).toThrow(/CHECK constraint failed/);
  });

  it('refuses rows that point at a task or contributor that does not exist', () => {
    expect(() =>
      db.assignments.insertOffered({
        taskId,
        contributorId: 999,
        source: 'operator',
        requestId: null,
        expertiseOverride: false,
        createdAt: 1_000,
      }),
    ).toThrow(/FOREIGN KEY constraint failed/);
    expect(() =>
      db.events.insert({
        taskId: 999,
        at: 1_000,
        actor: 'system',
        type: 'routing.started',
        message: 'An event for a task that does not exist.',
        data: null,
        requestId: null,
        assignmentId: null,
      }),
    ).toThrow(/FOREIGN KEY constraint failed/);
  });

  it('bumps the version and the updated time on every transition, and only then', () => {
    expect(db.tasks.get(taskId)).toMatchObject({ version: 0, updatedAt: 1_000 });

    db.tasks.applyTransition(taskId, {
      status: 'needs_attention',
      attentionReason: 'no_match',
      attentionDetail: 'No match',
      at: 5_000,
    });

    expect(db.tasks.get(taskId)).toMatchObject({
      status: 'needs_attention',
      attentionReason: 'no_match',
      version: 1,
      createdAt: 1_000,
      updatedAt: 5_000,
    });
  });

  describe('on disk', () => {
    let directory: string;

    beforeEach(() => {
      directory = mkdtempSync(join(tmpdir(), 'routing-desk-test-db-'));
    });

    afterEach(() => {
      rmSync(directory, { recursive: true, force: true });
    });

    it('is exactly one file, and reopening it keeps what was written', () => {
      const path = join(directory, 'desk.db');
      const first = openDatabase(path);
      first.tx(() => {
        first.contributors.insert({ name: 'Ben Ortiz', expertise: ['financial_engineering'], available: false });
      });
      first.close();

      // Opening applies the schema again; that must not disturb an existing database.
      const second = openDatabase(path);
      const contributors = second.contributors.list();
      second.close();

      expect(contributors).toEqual([
        { id: 1, name: 'Ben Ortiz', expertise: ['financial_engineering'], available: false },
      ]);
      expect(readdirSync(directory)).toEqual(['desk.db']);
    });
  });
});
