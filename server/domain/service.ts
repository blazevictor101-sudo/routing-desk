/**
 * Every state transition in the system (DESIGN.md section 4), in one place.
 *
 * Each public function is one synchronous transaction (R4): it reads what it needs,
 * decides, writes the task, request, assignment and event rows together, and queues its
 * side effects — handing a request to the engine, notifying browsers — to run only once
 * that transaction has committed.
 *
 * Two conventions hold throughout:
 * - a transition changes the task row exactly once (moveTask or flagForAttention), which
 *   is what bumps its version; an ignored late result does not touch the task at all;
 * - whatever the task was waiting on is closed BEFORE anything new is inserted, because
 *   SQLite checks the one-pending / one-active unique indexes per statement.
 */
import { taskRef } from '../../shared/format';
import { DEFAULT_ENGINE_SCENARIO, EXPERTISE_AREAS } from '../../shared/types';
import type {
  AttentionReason,
  EngineScenario,
  Expertise,
  Id,
  Millis,
  NoCandidatesEventData,
  Priority,
  RequestClosedReason,
  RequestTrigger,
  RosterApplyResult,
  TaskStatus,
} from '../../shared/types';
import type { Clock } from '../clock';
import type { ActiveAssignmentRecord, AssignmentRecord } from '../db/assignments';
import type { ContributorRecord } from '../db/contributors';
import type { Database } from '../db/database';
import type { NewEvent } from '../db/events';
import type { RequestAnswer, RequestRecord } from '../db/requests';
import type { TaskRecord } from '../db/tasks';
import type { EngineRequest, EngineResult, RoutingEngine } from '../engine/types';
import type { RosterPlan } from '../roster/plan';
import { findRouteCandidates } from './candidates';
import { DomainError } from './errors';
import * as messages from './messages';
import type { ClosedWork, StaleMatchProblem } from './messages';

export interface ServiceDependencies {
  db: Database;
  clock: Clock;
  engine: RoutingEngine;
  /** Called once after every commit that wrote at least one event. */
  publish: () => void;
}

export interface CreateTaskInput {
  title: string;
  description: string;
  expertise: Expertise;
  priority: Priority;
  /** Simulation only: how the engine should behave for the first routing request. */
  scenario: EngineScenario;
}

export type ContributorResponse = 'accept' | 'decline' | 'fail';

/** What an operator may change about a contributor. A field left out is left alone. */
export interface ContributorChange {
  available?: boolean | undefined;
  expertise?: readonly Expertise[] | undefined;
}

export interface ReconcileSummary {
  /** Routing tasks whose request was issued again. */
  reissued: number;
  /** Routing tasks that had nobody left to route to and now need attention instead. */
  withoutCandidates: number;
}

export interface RoutingService {
  /** Creates a task and starts routing it. Returns the new task's id. */
  createTask(input: CreateTaskInput): Id;
  rerouteTask(taskId: Id, expectedVersion: number, scenario: EngineScenario): void;
  offerTask(taskId: Id, expectedVersion: number, contributorId: Id): void;
  cancelTask(taskId: Id, expectedVersion: number): void;
  completeTask(taskId: Id, expectedVersion: number): void;
  /** Returns the id of the task the assignment belongs to. */
  respondToAssignment(assignmentId: Id, response: ContributorResponse, reason: string | null): Id;
  setContributorAvailability(contributorId: Id, available: boolean): void;
  /**
   * Availability, expertise or both, in one transaction. Like availability, expertise
   * gates NEW offers only: no assignment or request is touched and no task version moves.
   */
  updateContributor(contributorId: Id, change: ContributorChange): void;
  /**
   * Applies a planned roster import, all of it or none of it, in one transaction.
   * `expectedRosterVersion` is the roster the plan was previewed against; null skips the
   * check (the seed, which plans against the empty database it is about to fill).
   */
  importRoster(plan: RosterPlan, expectedRosterVersion: number | null): RosterApplyResult;
  /** The engine's answer to a request. Throws if it cannot be applied; nothing is changed then. */
  applyEngineResult(requestId: Id, result: EngineResult): void;
  /** Run once at boot on an existing database, before any request is served. */
  reconcileAfterRestart(): ReconcileSummary;
}

/** Every status from which something can still happen. Re-route, manual offer and cancel start here. */
const OPEN_STATUSES: readonly TaskStatus[] = ['routing', 'offered', 'assigned', 'needs_attention'];

/** How a refusal describes the state the task is in: "T-3 cannot be re-routed: it is …". */
const STATUS_PHRASE: Record<TaskStatus, string> = {
  routing: 'still being routed',
  offered: 'on offer and not yet accepted',
  assigned: 'assigned',
  needs_attention: 'waiting for an operator decision',
  completed: 'already completed',
  cancelled: 'already cancelled',
};

interface ClosedWorkReport {
  /** For the command's message. */
  closed: ClosedWork;
  /** The same facts in structured form, for the command's event data. */
  facts: Record<string, unknown>;
}

export function createRoutingService(dependencies: ServiceDependencies): RoutingService {
  const { db, clock, engine, publish } = dependencies;

  // -------------------------------------------------------------------------
  // Lookups and guards
  // -------------------------------------------------------------------------

  function requireTask(taskId: Id): TaskRecord {
    const task = db.tasks.get(taskId);
    if (!task) throw new DomainError('not_found', `There is no task ${taskRef(taskId)}.`);
    return task;
  }

  /** R5: an operator command applies only to the version of the task the operator saw. */
  function requireVersion(task: TaskRecord, expectedVersion: number): void {
    if (task.version !== expectedVersion) {
      throw new DomainError(
        'version_conflict',
        `${taskRef(task.id)} changed while you were deciding (you saw version ${expectedVersion}; it is now version ${task.version}). Your action was not applied.`,
        task.id,
      );
    }
  }

  function requireStatus(task: TaskRecord, allowed: readonly TaskStatus[], action: string): void {
    if (!allowed.includes(task.status)) {
      throw new DomainError(
        'invalid_state',
        `${taskRef(task.id)} cannot be ${action}: it is ${STATUS_PHRASE[task.status]}.`,
        task.id,
      );
    }
  }

  /**
   * For ids that came out of our own rows. A foreign key guarantees the contributor
   * exists, so a miss here is a bug and is reported as one, not as a refused command.
   */
  function contributorById(contributorId: Id): ContributorRecord {
    const contributor = db.contributors.get(contributorId);
    if (!contributor) throw new Error(`Contributor ${contributorId} does not exist.`);
    return contributor;
  }

  // -------------------------------------------------------------------------
  // Building blocks shared by several transitions
  // -------------------------------------------------------------------------

  function recordEvent(event: NewEvent): void {
    db.events.insert(event);
    // Asked for by every event, run once per commit: the queue ignores a function it
    // already holds, and drops everything if the transaction rolls back.
    db.afterCommit(publish);
  }

  function moveTask(taskId: Id, status: Exclude<TaskStatus, 'needs_attention'>, at: Millis): void {
    db.tasks.applyTransition(taskId, { status, attentionReason: null, attentionDetail: null, at });
  }

  function flagForAttention(taskId: Id, reason: AttentionReason, detail: string, at: Millis): void {
    db.tasks.applyTransition(taskId, {
      status: 'needs_attention',
      attentionReason: reason,
      attentionDetail: detail,
      at,
    });
  }

  /**
   * Closes whatever the task is waiting on: its pending request becomes superseded (R1)
   * and its active assignment withdrawn. Every command that moves a task on calls this
   * first, before it inserts anything.
   */
  function closeOpenWork(
    taskId: Id,
    reason: Exclude<RequestClosedReason, 'server_restart'>,
    at: Millis,
  ): ClosedWorkReport {
    const pending = db.requests.getPending(taskId);
    const active = db.assignments.getActive(taskId);

    if (pending) {
      db.requests.closeIfPending(pending.id, {
        status: 'superseded',
        closedAt: at,
        closedReason: reason,
        answer: null,
      });
    }
    if (active) {
      db.assignments.end(active.id, 'withdrawn', null, at);
    }

    return describeClosedWork(pending, active, at);
  }

  /**
   * A task waits on a request or on an assignment, never both, so describing the first
   * one found describes everything that was closed.
   */
  function describeClosedWork(
    pending: RequestRecord | undefined,
    active: ActiveAssignmentRecord | undefined,
    at: Millis,
  ): ClosedWorkReport {
    if (pending) {
      const pendingMs = at - pending.startedAt;
      return {
        closed: { kind: 'pending_request', attempt: pending.attempt, pendingMs },
        facts: {
          supersededRequestId: pending.id,
          supersededAttempt: pending.attempt,
          pendingMs,
        },
      };
    }
    if (active) {
      const contributorName = contributorById(active.contributorId).name;
      return {
        closed: {
          kind: active.status === 'offered' ? 'open_offer' : 'accepted_assignment',
          contributorName,
        },
        facts: {
          withdrawnAssignmentId: active.id,
          withdrawnContributorId: active.contributorId,
        },
      };
    }
    return { closed: { kind: 'nothing' }, facts: {} };
  }

  /**
   * DESIGN.md section 4, "Start routing". Used by create, re-route and the boot
   * re-issue. The caller has already closed anything the task was waiting on.
   */
  function startRouting(
    task: TaskRecord,
    trigger: RequestTrigger,
    scenario: EngineScenario,
    at: Millis,
  ): 'sent' | 'no_candidates' {
    const { eligible, excluded } = findRouteCandidates(db, task);

    // With nobody to choose from the engine could only say "no match" or hang, so it is
    // not asked; the operator is told who was left out instead.
    if (eligible.length === 0) {
      flagForAttention(
        task.id,
        'no_candidates',
        messages.noCandidatesDetail(task.expertise, excluded),
        at,
      );
      recordEvent({
        taskId: task.id,
        at,
        actor: 'system',
        type: 'routing.skipped_no_candidates',
        message: messages.routingSkipped(task.expertise, excluded),
        data: { excluded } satisfies NoCandidatesEventData,
        requestId: null,
        assignmentId: null,
      });
      return 'no_candidates';
    }

    const attempt = db.requests.countForTask(task.id) + 1;
    const requestId = db.requests.insertPending({
      taskId: task.id,
      attempt,
      trigger,
      scenario,
      candidates: eligible,
      excluded,
      startedAt: at,
    });
    moveTask(task.id, 'routing', at);
    recordEvent({
      taskId: task.id,
      at,
      actor: 'system',
      type: 'routing.started',
      message: messages.routingStarted({ attempt, trigger, candidates: eligible, excluded }),
      data: { attempt, trigger, candidates: eligible, excluded },
      requestId,
      assignmentId: null,
    });

    const engineRequest: EngineRequest = {
      requestId,
      candidateIds: eligible.map((candidate) => candidate.contributorId),
      scenario,
    };
    // After commit, never before: the engine must not hold a request whose row could
    // still be rolled back.
    db.afterCommit(() => {
      engine.route(engineRequest, (result) => receiveEngineResult(requestId, result));
    });
    return 'sent';
  }

  // -------------------------------------------------------------------------
  // The engine answering
  // -------------------------------------------------------------------------

  /**
   * What the engine's callback calls. A bug in applying an answer must not take the
   * process down with it: the transaction has rolled back, so the request is still
   * pending and simply reads as overdue (R2) until an operator acts.
   */
  function receiveEngineResult(requestId: Id, result: EngineResult): void {
    try {
      applyEngineResult(requestId, result);
    } catch (error) {
      console.error(
        `Could not apply the engine's answer to request ${requestId}; it stays pending.`,
        error,
      );
    }
  }

  function applyEngineResult(requestId: Id, result: EngineResult): void {
    db.tx(() => {
      const request = db.requests.get(requestId);
      if (!request) {
        throw new Error(`The engine answered request ${requestId}, which does not exist.`);
      }

      const at = clock();
      const task = requireTask(request.taskId);
      const selected = result.kind === 'match' ? contributorById(result.contributorId) : null;
      const problem = selected ? findStaleMatchProblem(request, task, selected) : null;
      const answer: RequestAnswer = {
        returnedAt: at,
        outcome: result.kind,
        selectedContributorId: selected ? selected.id : null,
      };

      // R1, fencing: only the task's live request may change the task. The update is
      // conditional on the request still being pending, and its row count is the verdict.
      const wasLive = db.requests.closeIfPending(request.id, {
        status: problem === null ? 'applied' : 'rejected_stale',
        closedAt: at,
        closedReason: null,
        answer,
      });
      if (!wasLive) {
        recordLateResult(request, answer, selected, at);
        return;
      }

      const pendingMs = at - request.startedAt;
      if (selected === null) {
        applyNoMatch(request, pendingMs, at);
      } else if (problem === null) {
        applyMatch(request, selected, pendingMs, at);
      } else {
        applyStaleMatch(request, task, selected, problem, pendingMs, at);
      }
    });
  }

  /**
   * Apply-time validation. The candidate snapshot was taken when the request was sent;
   * two things can make it stale while the engine thinks: an availability toggle and an
   * expertise edit (from the panel or a roster upload). Both are checked against the
   * contributor as they are now, because both gate new offers and this is one.
   */
  function findStaleMatchProblem(
    request: RequestRecord,
    task: TaskRecord,
    selected: ContributorRecord,
  ): StaleMatchProblem | null {
    const wasCandidate = request.candidates.some(
      (candidate) => candidate.contributorId === selected.id,
    );
    if (!wasCandidate) return 'not_a_candidate';
    if (!selected.available) return 'unavailable';
    if (!selected.expertise.includes(task.expertise)) return 'lacks_expertise';
    return null;
  }

  /** The answer is written down and shown to the operator; the task itself is not touched. */
  function recordLateResult(
    request: RequestRecord,
    answer: RequestAnswer,
    selected: ContributorRecord | null,
    at: Millis,
  ): void {
    // The conditional update has just said this request is not pending, so the row read
    // a moment earlier in the same transaction must say so too.
    if (request.status === 'pending' || request.closedAt === null) {
      throw new Error(`Request ${request.id} could not be closed but still reads as pending.`);
    }

    db.requests.recordLateAnswer(request.id, answer);
    const lateByMs = at - request.closedAt;
    recordEvent({
      taskId: request.taskId,
      at,
      actor: 'engine',
      type: 'routing.late_result',
      message: messages.routingLateResult(
        request.attempt,
        lateByMs,
        request.status,
        selected ? selected.name : null,
      ),
      data: {
        attempt: request.attempt,
        lateByMs,
        closedAs: request.status,
        outcome: answer.outcome,
        contributorId: answer.selectedContributorId,
      },
      requestId: request.id,
      assignmentId: null,
    });
  }

  function applyNoMatch(request: RequestRecord, pendingMs: number, at: Millis): void {
    const candidateCount = request.candidates.length;
    flagForAttention(
      request.taskId,
      'no_match',
      messages.noMatchDetail(request.attempt, candidateCount),
      at,
    );
    recordEvent({
      taskId: request.taskId,
      at,
      actor: 'engine',
      type: 'routing.no_match',
      message: messages.routingNoMatch(request.attempt, pendingMs, candidateCount),
      data: { attempt: request.attempt, pendingMs, candidateCount },
      requestId: request.id,
      assignmentId: null,
    });
  }

  function applyMatch(
    request: RequestRecord,
    selected: ContributorRecord,
    pendingMs: number,
    at: Millis,
  ): void {
    const assignmentId = db.assignments.insertOffered({
      taskId: request.taskId,
      contributorId: selected.id,
      source: 'engine',
      requestId: request.id,
      // Apply-time validation has just confirmed the pick has the task's expertise.
      expertiseOverride: false,
      createdAt: at,
    });
    moveTask(request.taskId, 'offered', at);
    recordEvent({
      taskId: request.taskId,
      at,
      actor: 'engine',
      type: 'routing.matched',
      message: messages.routingMatched(request.attempt, pendingMs, selected.name),
      data: { attempt: request.attempt, pendingMs, contributorId: selected.id },
      requestId: request.id,
      assignmentId,
    });
  }

  function applyStaleMatch(
    request: RequestRecord,
    task: TaskRecord,
    selected: ContributorRecord,
    problem: StaleMatchProblem,
    pendingMs: number,
    at: Millis,
  ): void {
    flagForAttention(
      request.taskId,
      'stale_match',
      messages.staleMatchDetail(request.attempt, selected.name, problem, task.expertise),
      at,
    );
    recordEvent({
      taskId: request.taskId,
      at,
      actor: 'engine',
      type: 'routing.stale_match',
      message: messages.routingStaleMatch(
        request.attempt,
        pendingMs,
        selected.name,
        problem,
        task.expertise,
      ),
      data: { attempt: request.attempt, pendingMs, contributorId: selected.id, problem },
      requestId: request.id,
      assignmentId: null,
    });
  }

  // -------------------------------------------------------------------------
  // Operator commands
  // -------------------------------------------------------------------------

  function createTask(input: CreateTaskInput): Id {
    return db.tx(() => {
      const at = clock();
      const taskId = db.tasks.insert({
        title: input.title,
        description: input.description,
        expertise: input.expertise,
        priority: input.priority,
        createdAt: at,
      });
      recordEvent({
        taskId,
        at,
        actor: 'operator',
        type: 'task.created',
        message: messages.taskCreated(input.expertise, input.priority),
        data: { expertise: input.expertise, priority: input.priority },
        requestId: null,
        assignmentId: null,
      });
      // There is no draft status: creating a task submits it.
      startRouting(requireTask(taskId), 'submit', input.scenario, at);
      return taskId;
    });
  }

  function rerouteTask(taskId: Id, expectedVersion: number, scenario: EngineScenario): void {
    db.tx(() => {
      const task = requireTask(taskId);
      requireVersion(task, expectedVersion);
      requireStatus(task, OPEN_STATUSES, 're-routed');

      // The re-route guard, checked before anything is written: a re-route must never
      // destroy a working assignment only to arrive at "no candidates".
      const active = db.assignments.getActive(task.id);
      if (active && findRouteCandidates(db, task).eligible.length === 0) {
        const holder = contributorById(active.contributorId).name;
        throw new DomainError(
          'invalid_state',
          `No one else is eligible for ${taskRef(task.id)}, so re-routing would only take it away from ${holder}. Offer it to someone by hand instead.`,
          task.id,
        );
      }

      const at = clock();
      const { closed, facts } = closeOpenWork(task.id, 'rerouted', at);
      recordEvent({
        taskId: task.id,
        at,
        actor: 'operator',
        type: 'task.rerouted',
        message: messages.taskRerouted(closed),
        data: facts,
        requestId: null,
        assignmentId: null,
      });
      startRouting(task, 'reroute', scenario, at);
    });
  }

  function offerTask(taskId: Id, expectedVersion: number, contributorId: Id): void {
    db.tx(() => {
      const task = requireTask(taskId);
      requireVersion(task, expectedVersion);
      requireStatus(task, OPEN_STATUSES, 'offered to someone');

      const contributor = db.contributors.get(contributorId);
      if (!contributor) {
        throw new DomainError(
          'invalid_state',
          `There is no contributor ${contributorId} to offer ${taskRef(task.id)} to.`,
          task.id,
        );
      }
      if (!contributor.available) {
        throw new DomainError(
          'invalid_state',
          `${contributor.name} is marked unavailable and cannot be offered new work.`,
          task.id,
        );
      }
      const current = db.assignments.getActive(task.id);
      if (current && current.contributorId === contributor.id) {
        throw new DomainError(
          'invalid_state',
          `${contributor.name} already holds ${taskRef(task.id)}.`,
          task.id,
        );
      }

      // A manual offer is the operator's override: neither of these blocks it, but both
      // are written into the record so the timeline shows it was a deliberate choice.
      const expertiseOverride = !contributor.expertise.includes(task.expertise);
      const declinedEarlier = db.assignments
        .listForTask(task.id)
        .some(
          (assignment) =>
            assignment.contributorId === contributor.id && assignment.status === 'declined',
        );

      const at = clock();
      const { closed, facts } = closeOpenWork(task.id, 'manual_assignment', at);
      const assignmentId = db.assignments.insertOffered({
        taskId: task.id,
        contributorId: contributor.id,
        source: 'operator',
        requestId: null,
        // Stored with the offer: the contributor's expertise may be edited later, and
        // whether this was an override is a fact about the moment it was made.
        expertiseOverride,
        createdAt: at,
      });
      // Offered, not assigned: a contributor chosen by hand still has to accept, so there
      // is one acceptance path whoever made the offer.
      moveTask(task.id, 'offered', at);
      recordEvent({
        taskId: task.id,
        at,
        actor: 'operator',
        type: 'task.offered_manually',
        message: messages.taskOfferedManually(closed, {
          name: contributor.name,
          expertiseOverride,
          declinedEarlier,
        }),
        data: { contributorId: contributor.id, expertiseOverride, declinedEarlier, ...facts },
        requestId: null,
        assignmentId,
      });
    });
  }

  function cancelTask(taskId: Id, expectedVersion: number): void {
    db.tx(() => {
      const task = requireTask(taskId);
      requireVersion(task, expectedVersion);
      requireStatus(task, OPEN_STATUSES, 'cancelled');

      const at = clock();
      const { closed, facts } = closeOpenWork(task.id, 'cancelled', at);
      moveTask(task.id, 'cancelled', at);
      recordEvent({
        taskId: task.id,
        at,
        actor: 'operator',
        type: 'task.cancelled',
        message: messages.taskCancelled(closed),
        data: facts,
        requestId: null,
        assignmentId: null,
      });
    });
  }

  function completeTask(taskId: Id, expectedVersion: number): void {
    db.tx(() => {
      const task = requireTask(taskId);
      requireVersion(task, expectedVersion);
      requireStatus(task, ['assigned'], 'marked completed');

      const assignment = db.assignments.getActive(task.id);
      if (!assignment) {
        throw new Error(`${taskRef(task.id)} is assigned but has no active assignment.`);
      }

      const at = clock();
      db.assignments.end(assignment.id, 'completed', null, at);
      moveTask(task.id, 'completed', at);
      recordEvent({
        taskId: task.id,
        at,
        actor: 'operator',
        type: 'task.completed',
        message: messages.taskCompleted(),
        data: { contributorId: assignment.contributorId },
        requestId: null,
        assignmentId: assignment.id,
      });
    });
  }

  function requireContributor(contributorId: Id): ContributorRecord {
    const contributor = db.contributors.get(contributorId);
    if (!contributor) {
      throw new DomainError('not_found', `There is no contributor ${contributorId}.`);
    }
    return contributor;
  }

  /**
   * The contributor edits. None opens a transaction of its own: each is one step of a
   * command that has. Each returns whether anything changed, and records nothing when
   * nothing did. Each one that changes something moves the roster version, which is what
   * makes a roster upload previewed before the change refuse to apply after it.
   */
  function changeAvailability(contributor: ContributorRecord, available: boolean): boolean {
    // Setting it to what it already is changes nothing, so there is nothing to record.
    if (contributor.available === available) return false;

    // Only the flag changes. It gates new offers; assignments already made are left alone.
    db.contributors.setAvailable(contributor.id, available);
    db.meta.bumpRosterVersion();
    const activeLoad = db.assignments.countActiveForContributor(contributor.id);
    recordEvent({
      taskId: null,
      at: clock(),
      actor: 'operator',
      type: 'contributor.availability_changed',
      message: messages.availabilityChanged(contributor.name, available, activeLoad),
      data: { contributorId: contributor.id, available, activeLoad },
      requestId: null,
      assignmentId: null,
    });
    return true;
  }

  function changeExpertise(contributor: ContributorRecord, wanted: readonly Expertise[]): boolean {
    // Stored in the vocabulary's order whatever order it was sent in, so the same set of
    // areas is always the same value.
    const expertise = EXPERTISE_AREAS.filter((area) => wanted.includes(area));
    if (expertise.length === 0) {
      throw new DomainError(
        'validation',
        `${contributor.name} must keep at least one area of expertise.`,
      );
    }
    const added = expertise.filter((area) => !contributor.expertise.includes(area));
    const removed = contributor.expertise.filter((area) => !expertise.includes(area));
    if (added.length === 0 && removed.length === 0) return false;

    // Only the list changes. Like availability it gates new offers: assignments already
    // made stand, and a request in flight is judged against the new list when it answers.
    db.contributors.setExpertise(contributor.id, expertise);
    db.meta.bumpRosterVersion();
    recordEvent({
      taskId: null,
      at: clock(),
      actor: 'operator',
      type: 'contributor.expertise_changed',
      message: messages.expertiseChanged(contributor.name, added, removed),
      data: { contributorId: contributor.id, added, removed },
      requestId: null,
      assignmentId: null,
    });
    return true;
  }

  function updateContributor(contributorId: Id, change: ContributorChange): void {
    db.tx(() => {
      const contributor = requireContributor(contributorId);
      if (change.available !== undefined) changeAvailability(contributor, change.available);
      if (change.expertise !== undefined) changeExpertise(contributor, change.expertise);
    });
  }

  function setContributorAvailability(contributorId: Id, available: boolean): void {
    updateContributor(contributorId, { available });
  }

  // -------------------------------------------------------------------------
  // Roster import
  // -------------------------------------------------------------------------

  function addContributor(name: string, expertise: readonly Expertise[], available: boolean): void {
    const contributorId = db.contributors.insert({ name, expertise: [...expertise], available });
    db.meta.bumpRosterVersion();
    recordEvent({
      taskId: null,
      at: clock(),
      actor: 'operator',
      type: 'contributor.added',
      message: messages.contributorAdded(name, expertise, available),
      data: { contributorId, name, expertise, available },
      requestId: null,
      assignmentId: null,
    });
  }

  /** Assignments and events refer to a contributor by id, so the new name shows everywhere. */
  function renameContributor(contributor: ContributorRecord, name: string): void {
    db.contributors.setName(contributor.id, name);
    db.meta.bumpRosterVersion();
    recordEvent({
      taskId: null,
      at: clock(),
      actor: 'operator',
      type: 'contributor.renamed',
      message: messages.contributorRenamed(contributor.name, name),
      data: { contributorId: contributor.id, from: contributor.name, to: name },
      requestId: null,
      assignmentId: null,
    });
  }

  function importRoster(plan: RosterPlan, expectedRosterVersion: number | null): RosterApplyResult {
    return db.tx(() => {
      // R5 for the roster: the import applies only to the roster the operator previewed
      // against. Anything that changed a contributor since then has moved the version.
      const currentVersion = db.meta.rosterVersion();
      if (expectedRosterVersion !== null && expectedRosterVersion !== currentVersion) {
        throw new DomainError(
          'version_conflict',
          'The roster changed since this file was previewed, so nothing was imported. Preview the file again to see what it would do now.',
        );
      }
      if (plan.errors.length > 0) {
        throw new DomainError('validation', 'The roster file has errors, so nothing was imported.');
      }
      // A file that matches the roster changes nothing, so there is nothing to record.
      if (plan.steps.length === 0) return { rosterVersion: currentVersion, summary: plan.summary };

      // Same rule as a single edit, once per contributor: new offers only. No task is
      // touched, re-routed or bumped; a request in flight is judged when it answers.
      for (const step of plan.steps) {
        if (step.kind === 'add') {
          addContributor(step.name, step.expertise, step.available);
          continue;
        }
        if (step.name !== null) renameContributor(requireContributor(step.contributorId), step.name);
        // Read again after the rename, so the events that follow use the new name.
        const contributor = requireContributor(step.contributorId);
        if (step.available !== null) changeAvailability(contributor, step.available);
        if (step.expertise !== null) changeExpertise(contributor, step.expertise);
      }
      recordEvent({
        taskId: null,
        at: clock(),
        actor: 'operator',
        type: 'roster.imported',
        message: messages.rosterImported(plan.summary),
        data: { ...plan.summary },
        requestId: null,
        assignmentId: null,
      });
      return { rosterVersion: db.meta.rosterVersion(), summary: plan.summary };
    });
  }
  // -------------------------------------------------------------------------
  // The contributor responding
  // -------------------------------------------------------------------------

  function respondToAssignment(
    assignmentId: Id,
    response: ContributorResponse,
    reason: string | null,
  ): Id {
    return db.tx(() => {
      const assignment = db.assignments.get(assignmentId);
      if (!assignment) {
        throw new DomainError('not_found', `There is no assignment ${assignmentId}.`);
      }
      const contributor = contributorById(assignment.contributorId);
      const at = clock();

      switch (response) {
        case 'accept':
          acceptOffer(assignment, contributor, at);
          break;
        case 'decline':
          declineOffer(assignment, contributor, reason, at);
          break;
        case 'fail':
          failAssignment(assignment, contributor, reason, at);
          break;
      }
      return assignment.taskId;
    });
  }

  function requireOpenOffer(assignment: AssignmentRecord, action: string): void {
    if (assignment.status !== 'offered') {
      throw new DomainError(
        'invalid_state',
        `This offer cannot be ${action}: it is already ${assignment.status}.`,
        assignment.taskId,
      );
    }
  }

  function acceptOffer(
    assignment: AssignmentRecord,
    contributor: ContributorRecord,
    at: Millis,
  ): void {
    requireOpenOffer(assignment, 'accepted');
    const waitedMs = at - assignment.createdAt;

    db.assignments.markAccepted(assignment.id, at);
    moveTask(assignment.taskId, 'assigned', at);
    recordEvent({
      taskId: assignment.taskId,
      at,
      actor: 'contributor',
      type: 'assignment.accepted',
      message: messages.assignmentAccepted(contributor.name, waitedMs),
      data: { contributorId: contributor.id, waitedMs },
      requestId: null,
      assignmentId: assignment.id,
    });
  }

  function declineOffer(
    assignment: AssignmentRecord,
    contributor: ContributorRecord,
    reason: string | null,
    at: Millis,
  ): void {
    requireOpenOffer(assignment, 'declined');
    const waitedMs = at - assignment.createdAt;

    db.assignments.markDeclined(assignment.id, reason, at);
    flagForAttention(
      assignment.taskId,
      'declined',
      messages.declinedDetail(contributor.name, reason),
      at,
    );
    recordEvent({
      taskId: assignment.taskId,
      at,
      actor: 'contributor',
      type: 'assignment.declined',
      message: messages.assignmentDeclined(contributor.name, waitedMs, reason),
      data: { contributorId: contributor.id, waitedMs, reason },
      requestId: null,
      assignmentId: assignment.id,
    });
  }

  function failAssignment(
    assignment: AssignmentRecord,
    contributor: ContributorRecord,
    reason: string | null,
    at: Millis,
  ): void {
    if (assignment.status !== 'offered' && assignment.status !== 'accepted') {
      throw new DomainError(
        'invalid_state',
        `This assignment cannot fail: it is already ${assignment.status}.`,
        assignment.taskId,
      );
    }
    // Whether it failed as an open offer or after acceptance; the wording differs.
    const phase = assignment.status;
    const waitedMs = at - assignment.createdAt;

    db.assignments.end(assignment.id, 'failed', reason, at);
    flagForAttention(
      assignment.taskId,
      'assignment_failed',
      messages.assignmentFailedDetail(contributor.name, phase, reason),
      at,
    );
    recordEvent({
      taskId: assignment.taskId,
      at,
      actor: 'system',
      type: 'assignment.failed',
      message: messages.assignmentFailed(contributor.name, phase, waitedMs, reason),
      data: { contributorId: contributor.id, phase, waitedMs, reason },
      requestId: null,
      assignmentId: assignment.id,
    });
  }

  // -------------------------------------------------------------------------
  // Restart
  // -------------------------------------------------------------------------

  /**
   * R3: the one thing the system retries on its own. A request that was in flight when
   * the process died is known to be unanswerable — the timer that would have answered it
   * went with the process — so it is marked lost and issued again.
   */
  function reconcileAfterRestart(): ReconcileSummary {
    const summary: ReconcileSummary = { reissued: 0, withoutCandidates: 0 };
    for (const task of db.tasks.listByStatus('routing')) {
      const outcome = db.tx(() => reissueAfterRestart(task));
      if (outcome === 'sent') {
        summary.reissued += 1;
      } else {
        summary.withoutCandidates += 1;
      }
    }
    return summary;
  }

  function reissueAfterRestart(task: TaskRecord): 'sent' | 'no_candidates' {
    const at = clock();
    const pending = db.requests.getPending(task.id);

    if (pending) {
      db.requests.closeIfPending(pending.id, {
        status: 'lost',
        closedAt: at,
        closedReason: 'server_restart',
        answer: null,
      });
      const pendingMs = at - pending.startedAt;
      recordEvent({
        taskId: task.id,
        at,
        actor: 'system',
        type: 'routing.lost',
        message: messages.routingLost(pending.attempt, pendingMs),
        data: { attempt: pending.attempt, pendingMs },
        requestId: pending.id,
        assignmentId: null,
      });
    }

    // A routing task with no pending request should not exist. If one does, starting it
    // again heals it; leaving it would have it wait forever on nothing.
    const scenario = pending ? pending.scenario : DEFAULT_ENGINE_SCENARIO;
    return startRouting(task, 'restart_reissue', scenario, at);
  }

  return {
    createTask,
    rerouteTask,
    offerTask,
    cancelTask,
    completeTask,
    respondToAssignment,
    setContributorAvailability,
    updateContributor,
    importRoster,
    applyEngineResult,
    reconcileAfterRestart,
  };
}
