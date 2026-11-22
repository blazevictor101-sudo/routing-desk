/**
 * Test harness: the real service and read models on an in-memory database, with an
 * engine that answers only when a test tells it to and a clock that moves only when a
 * test moves it. Nothing here sleeps or uses fake timers.
 */
import type { Expertise, Id, TaskDetail } from '../../shared/types';
import { createSettableClock } from '../clock';
import { openDatabase } from '../db/database';
import { createReadModels } from '../domain/readModels';
import { createRoutingService } from '../domain/service';
import type { CreateTaskInput } from '../domain/service';
import { ManualEngine } from '../engine/manual';

/** Where every test's clock starts. An arbitrary fixed moment. */
export const T0 = Date.UTC(2026, 0, 12, 9, 0, 0);

export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export type TestDesk = ReturnType<typeof createTestDesk>;

/** @param onPublish called whenever the service tells subscribers something was committed. */
export function createTestDesk(onPublish: () => void = () => {}) {
  const db = openDatabase(':memory:');
  const clock = createSettableClock(T0);
  const engine = new ManualEngine();
  let publishCount = 0;

  const service = createRoutingService({
    db,
    clock: clock.now,
    engine,
    publish: () => {
      publishCount += 1;
      onPublish();
    },
  });
  const readModels = createReadModels({ db, clock: clock.now });

  function detail(taskId: Id): TaskDetail {
    const task = readModels.getTaskDetail(taskId);
    if (!task) throw new Error(`Test: there is no task ${taskId}.`);
    return task;
  }

  function pendingRequestId(taskId: Id): Id {
    const request = detail(taskId).currentRequest;
    if (!request) throw new Error(`Test: task ${taskId} has no pending request.`);
    return request.id;
  }

  function activeAssignmentId(taskId: Id): Id {
    const assignment = detail(taskId).currentAssignment;
    if (!assignment) throw new Error(`Test: task ${taskId} has no active assignment.`);
    return assignment.id;
  }

  return {
    db,
    clock,
    engine,
    service,
    readModels,
    detail,
    pendingRequestId,
    activeAssignmentId,

    /** How many times the service has notified subscribers. */
    publishCount: () => publishCount,

    addContributor(name: string, expertise: Expertise[], available = true): Id {
      return db.contributors.insert({ name, expertise, available });
    },

    /** Creates a normal-priority corporate-finance task unless told otherwise. */
    createTask(overrides: Partial<CreateTaskInput> = {}): Id {
      return service.createTask({
        title: 'Reconcile the ledger',
        description: '',
        expertise: 'corporate_finance',
        priority: 'normal',
        scenario: 'realistic',
        ...overrides,
      });
    },

    version(taskId: Id): number {
      return detail(taskId).version;
    },

    /** Every message in the task's timeline, oldest first. */
    messages(taskId: Id): string[] {
      return detail(taskId).events.map((event) => event.message);
    },

    /** The engine answers the task's pending request with a match. */
    engineSelects(taskId: Id, contributorId: Id): void {
      engine.answer(pendingRequestId(taskId), { kind: 'match', contributorId });
    },

    /** The task's current offeree accepts. */
    accept(taskId: Id): void {
      service.respondToAssignment(activeAssignmentId(taskId), 'accept', null);
    },
  };
}
