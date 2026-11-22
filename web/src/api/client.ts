/**
 * One typed function per endpoint in DESIGN §7. Nothing here knows about React or the
 * query cache.
 */
import type {
  ApiErrorBody,
  ApiErrorCode,
  AssignTaskBody,
  CancelTaskBody,
  CompleteTaskBody,
  ContributorView,
  CreateTaskBody,
  Id,
  RerouteTaskBody,
  RespondToAssignmentBody,
  RosterApplyResult,
  RosterError,
  RosterPreview,
  UpdateContributorBody,
  StateSnapshot,
  TaskDetail,
} from '../../../shared/types';

/** The server refused a request and said why, in the contract's error shape. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  /** The task as it is now, when the server sent it (`version_conflict`, `invalid_state`). */
  readonly task: TaskDetail | undefined;
  /** Every problem in an uploaded roster file, when that is why it was refused. */
  readonly rosterErrors: RosterError[] | undefined;

  constructor(status: number, body: ApiErrorBody) {
    super(body.error.message);
    this.name = 'ApiError';
    this.status = status;
    this.code = body.error.code;
    this.task = body.task;
    this.rosterErrors = body.rosterErrors;
  }
}

export function fetchState(): Promise<StateSnapshot> {
  return request('GET', '/api/state');
}

export function fetchTask(taskId: Id): Promise<TaskDetail> {
  return request('GET', `/api/tasks/${taskId}`);
}

export function createTask(body: CreateTaskBody): Promise<TaskDetail> {
  return request('POST', '/api/tasks', body);
}

export function rerouteTask(taskId: Id, body: RerouteTaskBody): Promise<TaskDetail> {
  return request('POST', `/api/tasks/${taskId}/reroute`, body);
}

export function assignTask(taskId: Id, body: AssignTaskBody): Promise<TaskDetail> {
  return request('POST', `/api/tasks/${taskId}/assign`, body);
}

export function cancelTask(taskId: Id, body: CancelTaskBody): Promise<TaskDetail> {
  return request('POST', `/api/tasks/${taskId}/cancel`, body);
}

export function completeTask(taskId: Id, body: CompleteTaskBody): Promise<TaskDetail> {
  return request('POST', `/api/tasks/${taskId}/complete`, body);
}

export function respondToAssignment(
  assignmentId: Id,
  body: RespondToAssignmentBody,
): Promise<TaskDetail> {
  return request('POST', `/api/assignments/${assignmentId}/respond`, body);
}

export function updateContributor(
  contributorId: Id,
  body: UpdateContributorBody,
): Promise<ContributorView> {
  return request('PATCH', `/api/contributors/${contributorId}`, body);
}

/**
 * What applying this roster file would do. Writes nothing. The body is the file's bytes
 * exactly as chosen: the server has to see them to work out the encoding Excel used.
 */
export function previewRoster(file: ArrayBuffer): Promise<RosterPreview> {
  return send('POST', '/api/roster/preview', { contentType: 'text/csv', body: file });
}

/** Applies the file, on condition that the roster is still the one that was previewed. */
export function applyRoster(
  file: ArrayBuffer,
  expectedRosterVersion: number,
): Promise<RosterApplyResult> {
  return send('POST', `/api/roster/apply?expectedRosterVersion=${expectedRosterVersion}`, {
    contentType: 'text/csv',
    body: file,
  });
}

function request<Result>(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: unknown,
): Promise<Result> {
  return send(
    method,
    path,
    body === undefined ? undefined : { contentType: 'application/json', body: JSON.stringify(body) },
  );
}

async function send<Result>(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  payload?: { contentType: string; body: BodyInit },
): Promise<Result> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: payload ? { 'Content-Type': payload.contentType } : undefined,
      body: payload?.body,
    });
  } catch {
    // fetch rejects with a bare TypeError; the operator needs a sentence instead.
    throw new Error('The server could not be reached.');
  }

  const answer = await readJson(response);

  if (response.ok && answer !== undefined) {
    // The contract types are trusted from here on: the server is the same codebase,
    // built against the same shared/types, so the client does not re-validate payloads.
    return answer as Result;
  }
  if (isApiErrorBody(answer)) throw new ApiError(response.status, answer);

  // Not something the API wrote — typically the dev proxy answering while the API is down.
  throw new Error(`The server gave an unexpected answer (HTTP ${response.status}).`);
}

/** The parsed body, or undefined when it is not JSON. */
async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function isApiErrorBody(payload: unknown): payload is ApiErrorBody {
  if (typeof payload !== 'object' || payload === null || !('error' in payload)) return false;
  const { error } = payload;
  if (typeof error !== 'object' || error === null) return false;
  return (
    'code' in error &&
    typeof error.code === 'string' &&
    'message' in error &&
    typeof error.message === 'string'
  );
}
