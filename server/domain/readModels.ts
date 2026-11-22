/**
 * Builds the views in shared/types.ts from the rows. Nothing here writes.
 *
 * "Current" facts are looked up, never stored (R7): a task's current request is its
 * pending row and its current assignment is its offered-or-accepted row. The lookups are
 * one indexed read each against an in-process database, so a snapshot of every task is
 * a few point reads per task with no network round trip — simple, and fast enough that
 * batching them would only add code.
 */
import { TERMINAL_TASK_STATUSES } from '../../shared/types';
import type {
  AssignCandidate,
  AssignmentView,
  ContributorView,
  CurrentAssignmentSummary,
  Id,
  LateSuggestion,
  RouteCandidates,
  RoutingRequestView,
  StateSnapshot,
  TaskDetail,
  TaskSummary,
} from '../../shared/types';
import type { Clock } from '../clock';
import { APP_CONFIG } from '../config';
import type { ActiveAssignmentRecord, AssignmentRecord } from '../db/assignments';
import type { ContributorRecord } from '../db/contributors';
import type { Database } from '../db/database';
import type { RequestRecord } from '../db/requests';
import type { TaskRecord } from '../db/tasks';
import { findRouteCandidates } from './candidates';
import * as messages from './messages';

/** How many events the activity feed carries. */
const RECENT_EVENT_LIMIT = 40;

export interface ReadModelDependencies {
  db: Database;
  clock: Clock;
}

export interface ReadModels {
  getStateSnapshot(): StateSnapshot;
  getTaskDetail(taskId: Id): TaskDetail | undefined;
  getContributor(contributorId: Id): ContributorView | undefined;
  /** Counts contributor changes; a roster upload is conditional on it. */
  getRosterVersion(): number;
}

type ContributorsById = ReadonlyMap<Id, ContributorRecord>;

export function createReadModels(dependencies: ReadModelDependencies): ReadModels {
  const { db, clock } = dependencies;

  function indexContributors(): ContributorsById {
    return new Map(db.contributors.list().map((contributor) => [contributor.id, contributor]));
  }

  /** Foreign keys guarantee the contributor exists; a miss is a bug, so it is loud. */
  function contributorFrom(contributors: ContributorsById, contributorId: Id): ContributorRecord {
    const contributor = contributors.get(contributorId);
    if (!contributor) throw new Error(`Contributor ${contributorId} does not exist.`);
    return contributor;
  }

  // -------------------------------------------------------------------------
  // Task summary
  // -------------------------------------------------------------------------

  function toCurrentAssignment(
    active: ActiveAssignmentRecord,
    contributors: ContributorsById,
  ): CurrentAssignmentSummary {
    const contributor = contributorFrom(contributors, active.contributorId);
    return {
      id: active.id,
      contributorId: contributor.id,
      contributorName: contributor.name,
      contributorAvailable: contributor.available,
      status: active.status,
      source: active.source,
      createdAt: active.createdAt,
      respondedAt: active.respondedAt,
    };
  }

  /**
   * The stored detail is what was true when the task stopped, and for most reasons that is
   * the right thing to show: a decline stays a decline. "No one to route to" is different.
   * It describes the roster, which moves on without the task, so it is composed from who is
   * eligible now. The stored column and the events keep the original wording as history.
   */
  function currentAttentionDetail(task: TaskRecord): string | null {
    if (task.status !== 'needs_attention' || task.attentionReason !== 'no_candidates') {
      return task.attentionDetail;
    }
    const { eligible, excluded } = findRouteCandidates(db, task);
    return eligible.length === 0
      ? messages.noCandidatesDetail(task.expertise, excluded)
      : messages.eligibleNowDetail(eligible);
  }

  function toTaskSummary(task: TaskRecord, contributors: ContributorsById): TaskSummary {
    const pending = db.requests.getPending(task.id);
    const active = db.assignments.getActive(task.id);
    return {
      id: task.id,
      title: task.title,
      description: task.description,
      expertise: task.expertise,
      priority: task.priority,
      status: task.status,
      attentionReason: task.attentionReason,
      attentionDetail: currentAttentionDetail(task),
      version: task.version,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
      routingAttempts: db.requests.countForTask(task.id),
      currentRequest: pending
        ? {
            id: pending.id,
            attempt: pending.attempt,
            startedAt: pending.startedAt,
            candidateCount: pending.candidates.length,
            scenario: pending.scenario,
          }
        : null,
      currentAssignment: active ? toCurrentAssignment(active, contributors) : null,
    };
  }

  // -------------------------------------------------------------------------
  // Task detail
  // -------------------------------------------------------------------------

  function toRequestView(
    request: RequestRecord,
    contributors: ContributorsById,
  ): RoutingRequestView {
    return {
      id: request.id,
      taskId: request.taskId,
      attempt: request.attempt,
      status: request.status,
      trigger: request.trigger,
      scenario: request.scenario,
      candidates: request.candidates,
      excluded: request.excluded,
      startedAt: request.startedAt,
      returnedAt: request.returnedAt,
      outcome: request.outcome,
      selectedContributorId: request.selectedContributorId,
      selectedContributorName:
        request.selectedContributorId === null
          ? null
          : contributorFrom(contributors, request.selectedContributorId).name,
      closedAt: request.closedAt,
      closedReason: request.closedReason,
    };
  }

  function toAssignmentView(
    assignment: AssignmentRecord,
    contributors: ContributorsById,
  ): AssignmentView {
    const contributor = contributorFrom(contributors, assignment.contributorId);
    return {
      id: assignment.id,
      taskId: assignment.taskId,
      contributorId: contributor.id,
      contributorName: contributor.name,
      source: assignment.source,
      requestId: assignment.requestId,
      status: assignment.status,
      reason: assignment.reason,
      // Stored when the offer was made, not derived: a contributor's expertise can be
      // edited afterwards, and that must not rewrite what an old offer was.
      expertiseOverride: assignment.expertiseOverride,
      createdAt: assignment.createdAt,
      respondedAt: assignment.respondedAt,
      endedAt: assignment.endedAt,
    };
  }

  /** How a contributor's most recent finished assignment on this task ended, if they had one. */
  function priorOutcomeOf(
    contributorId: Id,
    assignmentsNewestFirst: readonly AssignmentRecord[],
  ): AssignCandidate['priorOutcome'] {
    for (const assignment of assignmentsNewestFirst) {
      if (assignment.contributorId !== contributorId) continue;
      if (
        assignment.status === 'declined' ||
        assignment.status === 'failed' ||
        assignment.status === 'withdrawn'
      ) {
        return assignment.status;
      }
    }
    return null;
  }

  /** Everyone, for the manual-offer picker: matching expertise first, then by name. */
  function listAssignCandidates(
    task: TaskRecord,
    assignmentsNewestFirst: readonly AssignmentRecord[],
    contributors: ContributorsById,
  ): AssignCandidate[] {
    const isOpen = !TERMINAL_TASK_STATUSES.includes(task.status);
    const currentAssigneeId = db.assignments.getActive(task.id)?.contributorId ?? null;

    const candidates = [...contributors.values()].map((contributor): AssignCandidate => {
      const isCurrentAssignee = contributor.id === currentAssigneeId;
      return {
        contributorId: contributor.id,
        name: contributor.name,
        expertise: contributor.expertise,
        available: contributor.available,
        activeLoad: db.assignments.countActiveForContributor(contributor.id),
        matchesExpertise: contributor.expertise.includes(task.expertise),
        isCurrentAssignee,
        priorOutcome: priorOutcomeOf(contributor.id, assignmentsNewestFirst),
        // Mirrors what the service's manual-offer command would accept.
        selectable: isOpen && contributor.available && !isCurrentAssignee,
      };
    });

    return candidates.sort((a, b) => {
      if (a.matchesExpertise !== b.matchesExpertise) return a.matchesExpertise ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  /**
   * R1: a superseded request's answer is ignored, but it is still information. This
   * finds the most recent such answer that the operator could act on right now: a match
   * whose pick is available and has not already been tried on this task.
   */
  function findLateSuggestion(
    task: TaskRecord,
    requests: readonly RequestRecord[],
    assignments: readonly AssignmentRecord[],
    contributors: ContributorsById,
  ): LateSuggestion | null {
    // Once someone has accepted (or the task is closed) there is no decision left to inform.
    if (task.status === 'assigned' || TERMINAL_TASK_STATUSES.includes(task.status)) return null;

    const suggestions: LateSuggestion[] = [];
    for (const request of requests) {
      if (request.status !== 'superseded' || request.outcome !== 'match') continue;
      if (request.returnedAt === null || request.selectedContributorId === null) continue;

      const pick = contributorFrom(contributors, request.selectedContributorId);
      const alreadyTried = assignments.some((assignment) => assignment.contributorId === pick.id);
      if (!pick.available || alreadyTried) continue;

      suggestions.push({
        requestId: request.id,
        attempt: request.attempt,
        contributorId: pick.id,
        contributorName: pick.name,
        returnedAt: request.returnedAt,
      });
    }

    suggestions.sort((a, b) => b.returnedAt - a.returnedAt || b.requestId - a.requestId);
    return suggestions[0] ?? null;
  }

  function routeCandidatesFor(task: TaskRecord): RouteCandidates {
    // A closed task cannot be routed, so nobody is a candidate for it.
    if (TERMINAL_TASK_STATUSES.includes(task.status)) return { eligible: [], excluded: [] };
    return findRouteCandidates(db, task);
  }

  function getTaskDetail(taskId: Id): TaskDetail | undefined {
    const task = db.tasks.get(taskId);
    if (!task) return undefined;

    const contributors = indexContributors();
    const requests = db.requests.listForTask(task.id);
    const assignments = db.assignments.listForTask(task.id);

    return {
      ...toTaskSummary(task, contributors),
      requests: requests.map((request) => toRequestView(request, contributors)),
      assignments: assignments.map((assignment) => toAssignmentView(assignment, contributors)),
      events: db.events.listForTask(task.id),
      assignCandidates: listAssignCandidates(task, assignments, contributors),
      routeCandidates: routeCandidatesFor(task),
      lateSuggestion: findLateSuggestion(task, requests, assignments, contributors),
    };
  }

  // -------------------------------------------------------------------------
  // Contributors and the whole-state snapshot
  // -------------------------------------------------------------------------

  function toContributorView(contributor: ContributorRecord): ContributorView {
    const activeTasks = db.assignments.listHeldTasks(contributor.id);
    return {
      id: contributor.id,
      name: contributor.name,
      expertise: contributor.expertise,
      available: contributor.available,
      activeLoad: activeTasks.length,
      activeTasks,
    };
  }

  function getContributor(contributorId: Id): ContributorView | undefined {
    const contributor = db.contributors.get(contributorId);
    return contributor ? toContributorView(contributor) : undefined;
  }

  function getStateSnapshot(): StateSnapshot {
    const contributors = indexContributors();
    return {
      serverNow: clock(),
      config: APP_CONFIG,
      tasks: db.tasks.list().map((task) => toTaskSummary(task, contributors)),
      contributors: [...contributors.values()].map(toContributorView),
      recentEvents: db.events.listRecent(RECENT_EVENT_LIMIT),
    };
  }

  function getRosterVersion(): number {
    return db.meta.rosterVersion();
  }

  return { getStateSnapshot, getTaskDetail, getContributor, getRosterVersion };
}
