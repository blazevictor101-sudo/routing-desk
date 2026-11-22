/**
 * The API contract between server and web. Types and constants only — no runtime
 * dependencies, safe to import from either side.
 *
 * All timestamps are epoch milliseconds from the server's clock.
 */

export type Id = number;
export type Millis = number;

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/**
 * One project is one discipline, and a contributor's expertise is their sub-specialty
 * within it — the way an electrical-engineering project splits into circuit design, PCB
 * layout and firmware rather than spanning unrelated fields. This desk routes finance work.
 */
export const EXPERTISE_AREAS = [
  'corporate_finance',
  'investment_management',
  'financial_planning',
  'banking',
  'financial_engineering',
] as const;
export type Expertise = (typeof EXPERTISE_AREAS)[number];

export const EXPERTISE_LABELS: Record<Expertise, string> = {
  corporate_finance: 'Corporate finance',
  investment_management: 'Investment management',
  financial_planning: 'Financial planning',
  banking: 'Banking',
  financial_engineering: 'Financial engineering',
};

export const PRIORITIES = ['low', 'normal', 'high'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const TASK_STATUSES = [
  'routing',
  'offered',
  'assigned',
  'needs_attention',
  'completed',
  'cancelled',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Statuses from which nothing further can happen. */
export const TERMINAL_TASK_STATUSES: readonly TaskStatus[] = ['completed', 'cancelled'];

/** Why a task is in `needs_attention`. Null in every other status. */
export const ATTENTION_REASONS = [
  /** No eligible contributor existed, so the engine was not called. */
  'no_candidates',
  /** The engine answered "no match". */
  'no_match',
  /** The engine picked someone who was no longer available when the answer arrived. */
  'stale_match',
  /** The contributor declined the offer. */
  'declined',
  /** The offer or accepted assignment failed before work began. */
  'assignment_failed',
] as const;
export type AttentionReason = (typeof ATTENTION_REASONS)[number];

export const REQUEST_STATUSES = [
  /** Live: waiting on the engine. At most one per task. */
  'pending',
  /** Answered while live, and acted on (an offer was created, or the answer was "no match"). */
  'applied',
  /** Answered while live, but the selected contributor was no longer valid. */
  'rejected_stale',
  /**
   * No longer live because an operator moved the task on. The engine may still answer;
   * if it does, `returnedAt` / `outcome` are filled in — a late result, recorded and ignored.
   */
  'superseded',
  /** In flight when the server restarted; can never be answered. */
  'lost',
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export type RequestOutcome = 'match' | 'no_match';

/** Why a request stopped being live without its answer being used. */
export type RequestClosedReason =
  | 'manual_assignment'
  | 'rerouted'
  | 'cancelled'
  | 'server_restart';

/** What started a request. */
export type RequestTrigger = 'submit' | 'reroute' | 'restart_reissue';

export const ASSIGNMENT_STATUSES = [
  'offered',
  'accepted',
  'declined',
  'failed',
  'withdrawn',
  'completed',
] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

/** An assignment in one of these statuses is the task's single active assignment. */
export const ACTIVE_ASSIGNMENT_STATUSES: readonly AssignmentStatus[] = ['offered', 'accepted'];

export type AssignmentSource = 'engine' | 'operator';

/**
 * Simulation only: how the simulated engine behaves for one request.
 * Product code never branches on this; it is shown only inside "Simulation" UI.
 */
export const ENGINE_SCENARIOS = [
  'realistic',
  'quick_match',
  'slow_match',
  'never',
  'no_match',
] as const;
export type EngineScenario = (typeof ENGINE_SCENARIOS)[number];

export const DEFAULT_ENGINE_SCENARIO: EngineScenario = 'realistic';

export const ENGINE_SCENARIO_LABELS: Record<EngineScenario, string> = {
  realistic: 'Realistic — usually 5–20 s, 1 in 5 never answer',
  quick_match: 'Quick match — answers in 2 s',
  slow_match: 'Slow match — answers after 30 s (past the overdue line)',
  never: 'Never answers',
  no_match: 'No match — answers after 6 s',
};

export type Actor = 'operator' | 'engine' | 'contributor' | 'system';

/**
 * One event per thing that happened. An operator action that supersedes a request or
 * withdraws an assignment says so in its own message and `data`, rather than emitting
 * separate "superseded" / "withdrawn" events.
 */
export const EVENT_TYPES = [
  /** operator: task created (routing starts in the same transaction). */
  'task.created',
  /** operator: sent (back) to automatic routing. */
  'task.rerouted',
  /** operator: offered to a contributor by hand. Carries `assignmentId`. */
  'task.offered_manually',
  'task.cancelled',
  'task.completed',
  /** system: a request was handed to the engine. Carries `requestId`. */
  'routing.started',
  /** system: nobody was eligible, so the engine was not called. `data` is NoCandidatesEventData. */
  'routing.skipped_no_candidates',
  /** engine: answered with a match that was applied; an offer was created. */
  'routing.matched',
  /** engine: answered "no match". */
  'routing.no_match',
  /** engine: answered with someone who was no longer valid; not applied. */
  'routing.stale_match',
  /** engine: a request that was no longer live answered; recorded and ignored. */
  'routing.late_result',
  /** system: a request was in flight during a restart. */
  'routing.lost',
  'assignment.accepted',
  'assignment.declined',
  'assignment.failed',
  /** operator: a contributor was marked available / unavailable. No task. */
  'contributor.availability_changed',
  /** operator: a contributor's expertise areas were edited. No task. `data`: { contributorId, added, removed }. */
  'contributor.expertise_changed',
  /** operator: a roster upload added a contributor. No task. */
  'contributor.added',
  /** operator: a roster upload renamed a contributor. No task. `data`: { contributorId, from, to }. */
  'contributor.renamed',
  /** operator: a roster CSV was applied. No task. `data` is the RosterSummary. */
  'roster.imported',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** `data` of a `routing.skipped_no_candidates` event: who was left out, and why. */
export interface NoCandidatesEventData {
  excluded: ExclusionSnapshot[];
}

// Wording shared by server-written messages and the UI.

export const PRIORITY_LABELS: Record<Priority, string> = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
};

export const ATTENTION_REASON_LABELS: Record<AttentionReason, string> = {
  no_candidates: 'No one left to route to',
  no_match: 'The engine found no match',
  // Neutral on purpose: the pick may have been marked unavailable, lost the expertise,
  // or not been a candidate at all. The detail line says which.
  stale_match: "The engine's pick can no longer be offered the task",
  declined: 'Offer declined',
  assignment_failed: 'Assignment failed',
};

/** Reads naturally after a name: "Tomás Herrera (declined earlier)". */
export const EXCLUSION_REASON_LABELS: Record<ExclusionReason, string> = {
  unavailable: 'unavailable',
  previously_declined: 'declined earlier',
  previously_failed: 'assignment failed earlier',
  // True whether it was an open offer or an accepted assignment that was withdrawn.
  previously_withdrawn: 'taken back by an operator earlier',
  current_assignee: 'holds the task now',
};

// ---------------------------------------------------------------------------
// Views (server → client)
// ---------------------------------------------------------------------------

export interface AppConfig {
  /**
   * A pending request is "overdue" once it has been pending longer than this.
   * Equal to the top of the engine's usual response window.
   */
  overdueAfterMs: number;
  /** An offer is flagged "unanswered" once it has waited longer than this. It never expires. */
  offerQuietAfterMs: number;
  /** The engine's documented behaviour, for UI copy. */
  engine: { usualMinMs: number; usualMaxMs: number; hangRate: number };
}

export interface CandidateSnapshot {
  contributorId: Id;
  name: string;
  /** Active assignments (offered + accepted) the contributor had at snapshot time. */
  activeLoad: number;
}

export type ExclusionReason =
  | 'unavailable'
  | 'previously_declined'
  | 'previously_failed'
  | 'previously_withdrawn'
  /** Only in `routeCandidates`: the person who holds the task right now. */
  | 'current_assignee';

/** A contributor with matching expertise who is left out of automatic routing, and why. */
export interface ExclusionSnapshot {
  contributorId: Id;
  name: string;
  reason: ExclusionReason;
}

export interface RoutingRequestView {
  id: Id;
  taskId: Id;
  /** 1-based, per task. */
  attempt: number;
  status: RequestStatus;
  trigger: RequestTrigger;
  /** Simulation only. */
  scenario: EngineScenario;
  candidates: CandidateSnapshot[];
  excluded: ExclusionSnapshot[];
  startedAt: Millis;
  /** When the engine answered — possibly after the request was superseded (a late result). */
  returnedAt: Millis | null;
  outcome: RequestOutcome | null;
  selectedContributorId: Id | null;
  selectedContributorName: string | null;
  /** When the request stopped being live (answered, superseded or lost). */
  closedAt: Millis | null;
  closedReason: RequestClosedReason | null;
}

export interface AssignmentView {
  id: Id;
  taskId: Id;
  contributorId: Id;
  contributorName: string;
  source: AssignmentSource;
  /** The routing request that produced this assignment, when source is `engine`. */
  requestId: Id | null;
  status: AssignmentStatus;
  /** Decline or failure reason. */
  reason: string | null;
  /** True when the contributor's expertise does not include the task's (operator override). */
  expertiseOverride: boolean;
  createdAt: Millis;
  /** When the contributor accepted or declined. */
  respondedAt: Millis | null;
  /** When the assignment stopped being active. */
  endedAt: Millis | null;
}

export interface TaskEventView {
  id: Id;
  /** Null for events that are not about a task (contributor availability). */
  taskId: Id | null;
  /** For the activity feed, where the task is not otherwise in context. */
  taskTitle: string | null;
  at: Millis;
  actor: Actor;
  type: EventType;
  /** A complete, human-readable sentence. The timeline renders it as-is. */
  message: string;
  data: Record<string, unknown> | null;
  requestId: Id | null;
  assignmentId: Id | null;
}

/** The pending request a `routing` task is waiting on. */
export interface CurrentRequestSummary {
  id: Id;
  attempt: number;
  startedAt: Millis;
  candidateCount: number;
  /** Simulation only. */
  scenario: EngineScenario;
}

/** The active assignment of an `offered` or `assigned` task. */
export interface CurrentAssignmentSummary {
  id: Id;
  contributorId: Id;
  contributorName: string;
  /** Whether that contributor is currently marked available. */
  contributorAvailable: boolean;
  status: Extract<AssignmentStatus, 'offered' | 'accepted'>;
  source: AssignmentSource;
  /** When the offer was made. */
  createdAt: Millis;
  /** When it was accepted, if it has been. */
  respondedAt: Millis | null;
}

export interface TaskSummary {
  id: Id;
  title: string;
  description: string;
  expertise: Expertise;
  priority: Priority;
  status: TaskStatus;
  attentionReason: AttentionReason | null;
  /**
   * One-line explanation when `needs_attention`, e.g.
   * `Declined by Sofia Lindqvist — "At capacity until Thursday"`. Null otherwise.
   */
  attentionDetail: string | null;
  /** Optimistic-concurrency token. Send back as `expectedVersion` on operator commands. */
  version: number;
  createdAt: Millis;
  /** Time of the last applied transition (the last version bump). */
  updatedAt: Millis;
  /** Total routing requests ever started for this task. */
  routingAttempts: number;
  /** Non-null exactly when status is `routing`. */
  currentRequest: CurrentRequestSummary | null;
  /** Non-null exactly when status is `offered` or `assigned`. */
  currentAssignment: CurrentAssignmentSummary | null;
}

/** A contributor as shown in the manual-offer picker for one task. */
export interface AssignCandidate {
  contributorId: Id;
  name: string;
  expertise: Expertise[];
  available: boolean;
  activeLoad: number;
  matchesExpertise: boolean;
  isCurrentAssignee: boolean;
  /** How this contributor's most recent assignment for this task ended, if they had one. */
  priorOutcome: Extract<AssignmentStatus, 'declined' | 'failed' | 'withdrawn'> | null;
  /** False when the server would reject offering to them (unavailable, or already the assignee). */
  selectable: boolean;
}

/** What a re-route would send to the engine if issued right now. */
export interface RouteCandidates {
  eligible: CandidateSnapshot[];
  excluded: ExclusionSnapshot[];
}

/**
 * The most recent late result that is still useful: a superseded request that answered
 * with a match, whose pick is currently selectable in the offer picker.
 */
export interface LateSuggestion {
  requestId: Id;
  attempt: number;
  contributorId: Id;
  contributorName: string;
  returnedAt: Millis;
}

export interface TaskDetail extends TaskSummary {
  /** Newest first. */
  requests: RoutingRequestView[];
  /** Newest first. */
  assignments: AssignmentView[];
  /** Oldest first. */
  events: TaskEventView[];
  /** Everyone, for the manual-offer picker. Matching expertise first, then by name. */
  assignCandidates: AssignCandidate[];
  /** Who automatic routing would consider now, excluding the current assignee. */
  routeCandidates: RouteCandidates;
  lateSuggestion: LateSuggestion | null;
}

export interface ContributorView {
  id: Id;
  name: string;
  expertise: Expertise[];
  available: boolean;
  /** Count of active (offered + accepted) assignments. */
  activeLoad: number;
  activeTasks: Array<{
    taskId: Id;
    title: string;
    assignmentStatus: Extract<AssignmentStatus, 'offered' | 'accepted'>;
  }>;
}

export interface StateSnapshot {
  /** Server clock when the snapshot was taken; the client derives its clock offset from this. */
  serverNow: Millis;
  config: AppConfig;
  tasks: TaskSummary[];
  contributors: ContributorView[];
  /** Newest first, across all tasks. */
  recentEvents: TaskEventView[];
}

// ---------------------------------------------------------------------------
// Requests (client → server)
// ---------------------------------------------------------------------------

/** Creating a task submits it for routing. */
export interface CreateTaskBody {
  title: string;
  description?: string;
  expertise: Expertise;
  priority: Priority;
  /** Simulation only; defaults to `realistic`. */
  scenario?: EngineScenario;
}

export interface RerouteTaskBody {
  expectedVersion: number;
  /** Simulation only; defaults to `realistic` (never inherited from the previous attempt). */
  scenario?: EngineScenario;
}

export interface AssignTaskBody {
  expectedVersion: number;
  contributorId: Id;
}

export interface CancelTaskBody {
  expectedVersion: number;
}

export interface CompleteTaskBody {
  expectedVersion: number;
}

/** Simulation only: stands in for the contributor (or the delivery channel) responding. */
export interface RespondToAssignmentBody {
  response: 'accept' | 'decline' | 'fail';
  reason?: string;
}

/**
 * `PATCH /api/contributors/:id`. At least one field must be present. Both gate NEW offers
 * only: neither touches assignments already made, and neither bumps a task version.
 */
export interface UpdateContributorBody {
  available?: boolean;
  /** 1 to all areas, distinct. Every contributor has at least one. */
  expertise?: Expertise[];
}

// ---------------------------------------------------------------------------
// Roster CSV round trip: download, edit in a spreadsheet, upload with a preview
// ---------------------------------------------------------------------------

/** A problem in an uploaded roster file. Any error rejects the whole file. */
export interface RosterError {
  /** 1-based, as a spreadsheet shows it; the header is row 1. Null for whole-file problems. */
  row: number | null;
  /** The column header the problem is in, when it is in one cell. */
  column: string | null;
  /** A complete sentence the operator can act on. */
  message: string;
}

/** What applying an uploaded roster would do (or did) to one contributor. */
export interface RosterChange {
  /** Null for a contributor the file adds. */
  contributorId: Id | null;
  /** The name after the change. */
  name: string;
  kind:
    | 'added'
    | 'changed'
    /** Not in the file. Contributors are never deleted: history refers to them. */
    | 'marked_unavailable';
  rename: { from: string; to: string } | null;
  availability: { from: boolean; to: boolean } | null;
  areasAdded: Expertise[];
  areasRemoved: Expertise[];
}

export interface RosterSummary {
  added: number;
  changed: number;
  markedUnavailable: number;
  unchanged: number;
}

/** `POST /api/roster/preview` (body: the raw file bytes). Writes nothing. */
export interface RosterPreview {
  /**
   * Counter bumped by every contributor change, from the UI or an upload. Send it back as
   * `expectedRosterVersion` on apply: the import is conditional on the roster the operator
   * previewed against, exactly as task commands are conditional on `version`.
   */
  rosterVersion: number;
  summary: RosterSummary;
  /** Only contributors the file would change; empty when it matches the roster. */
  changes: RosterChange[];
  /** Non-empty means the file cannot be applied; `changes` is then empty. */
  errors: RosterError[];
}

/** `POST /api/roster/apply?expectedRosterVersion=N` (body: the same raw file bytes). */
export interface RosterApplyResult {
  rosterVersion: number;
  summary: RosterSummary;
}

// ---------------------------------------------------------------------------
// Errors and stream
// ---------------------------------------------------------------------------

export type ApiErrorCode =
  | 'validation'
  | 'not_found'
  /** The task changed since the operator's view; `task` carries the current state. */
  | 'version_conflict'
  /** The command is not allowed in the current state; nothing was changed. */
  | 'invalid_state';

export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string };
  /** Present on `version_conflict` and on `invalid_state` for task commands. */
  task?: TaskDetail;
  /** Present on `validation` from a roster upload: every problem in the file. */
  rosterErrors?: RosterError[];
}

/** Payload of the SSE `hello` event, sent once per connection. `change` events carry no data. */
export interface HelloEvent {
  serverNow: Millis;
}

/**
 * The stream also carries a data-less `ping` event at this interval. A browser cannot see
 * SSE comment lines, so without a real event it cannot tell a live stream from one a proxy
 * is holding half-open.
 */
export const STREAM_PING_INTERVAL_MS = 5_000;

/** With no `hello`, `change` or `ping` for this long, the client treats the stream as lost. */
export const STREAM_SILENCE_LIMIT_MS = 12_000;
