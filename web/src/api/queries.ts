/**
 * The query cache: two reads (the whole desk, and the one open task) and the commands
 * that change them.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import type {
  CreateTaskBody,
  EngineScenario,
  Expertise,
  Id,
  RespondToAssignmentBody,
  StateSnapshot,
  TaskDetail,
} from '../../../shared/types';
import type { TaskCommand } from '../lib/taskActions';
import {
  ApiError,
  applyRoster,
  assignTask,
  cancelTask,
  completeTask,
  createTask,
  fetchState,
  fetchTask,
  previewRoster,
  rerouteTask,
  respondToAssignment,
  updateContributor,
} from './client';

/**
 * The event stream is what keeps the screen current. Polling is the safety net for a
 * stream that is connected but silently not delivering (a buffering proxy, say).
 */
const SAFETY_NET_POLL_MS = 5000;

const stateKey = ['state'] as const;
const taskKey = (taskId: Id) => ['task', taskId] as const;

export interface ReceivedSnapshot {
  snapshot: StateSnapshot;
  /**
   * Server clock minus this browser's clock, measured the moment the snapshot arrived.
   * Every timer on screen is computed on the server's clock, so a browser whose clock
   * is wrong still shows the right elapsed times.
   */
  clockOffsetMs: number;
}

export function useStateQuery() {
  return useQuery({
    queryKey: stateKey,
    queryFn: async (): Promise<ReceivedSnapshot> => {
      const snapshot = await fetchState();
      return { snapshot, clockOffsetMs: snapshot.serverNow - Date.now() };
    },
    refetchInterval: SAFETY_NET_POLL_MS,
  });
}

/** The task open in the drawer. */
export function useTaskQuery(taskId: Id) {
  return useQuery({
    queryKey: taskKey(taskId),
    queryFn: () => fetchTask(taskId),
    refetchInterval: SAFETY_NET_POLL_MS,
  });
}

/** One operator command, with everything the server needs to accept or refuse it. */
export interface TaskCommandRequest {
  taskId: Id;
  command: TaskCommand;
  /** The task's version when the operator opened the action — not when they submitted it (R5). */
  expectedVersion: number;
  /** Simulation only. Sent with a re-route; no other command starts a routing request. */
  scenario: EngineScenario;
}

function sendTaskCommand(request: TaskCommandRequest): Promise<TaskDetail> {
  const { taskId, command, expectedVersion, scenario } = request;
  switch (command.kind) {
    case 'reroute':
      return rerouteTask(taskId, { expectedVersion, scenario });
    case 'assign':
      return assignTask(taskId, { expectedVersion, contributorId: command.contributorId });
    case 'cancel':
      return cancelTask(taskId, { expectedVersion });
    case 'complete':
      return completeTask(taskId, { expectedVersion });
  }
}

/**
 * Every command answers with the task as it now is. Writing that straight into the
 * cache means a quick second action carries the new version instead of conflicting
 * with the operator's own previous click.
 *
 * The returned promise settles once the desk has been refetched. Mutations wait for it,
 * so action buttons stay disabled until the queue rows show the new version too.
 */
async function storeTask(queryClient: QueryClient, task: TaskDetail): Promise<void> {
  // A fetch that started before the command could otherwise land after this write and
  // put the older task back.
  await queryClient.cancelQueries({ queryKey: taskKey(task.id) });
  queryClient.setQueryData<TaskDetail>(taskKey(task.id), task);
  await queryClient.invalidateQueries({ queryKey: stateKey });
}

/**
 * A refusal about a task carries the task as it is now (`version_conflict`,
 * `invalid_state`). Storing it lets the drawer show the real state behind the message.
 */
async function storeTaskFromRefusal(queryClient: QueryClient, error: Error): Promise<void> {
  if (error instanceof ApiError && error.task) await storeTask(queryClient, error.task);
}

export function useTaskCommandMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: sendTaskCommand,
    onSuccess: (task) => storeTask(queryClient, task),
    onError: (error) => storeTaskFromRefusal(queryClient, error),
  });
}

export function useCreateTaskMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateTaskBody) => createTask(body),
    onSuccess: (task) => storeTask(queryClient, task),
  });
}

/** Simulation only: the contributor's response to an offer or an accepted assignment. */
export function useRespondMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: { assignmentId: Id; body: RespondToAssignmentBody }) =>
      respondToAssignment(request.assignmentId, request.body),
    onSuccess: (task) => storeTask(queryClient, task),
    onError: (error) => storeTaskFromRefusal(queryClient, error),
  });
}

export function useSetAvailabilityMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: { contributorId: Id; available: boolean }) =>
      updateContributor(request.contributorId, { available: request.available }),
    // Availability decides who a task can be offered or routed to, so the open task's
    // candidate lists are out of date as well as the contributors panel.
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

export function useSetExpertiseMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: { contributorId: Id; expertise: Expertise[] }) =>
      updateContributor(request.contributorId, { expertise: request.expertise }),
    // Expertise decides who matches a task, exactly as availability decides who can be
    // offered one. Waiting for the refetch keeps the chips disabled until they show
    // the saved state, so a second click is never computed from the old one.
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

/** Asks what a roster file would change. Writes nothing, so nothing is refetched. */
export function useRosterPreviewMutation() {
  return useMutation({ mutationFn: (file: ArrayBuffer) => previewRoster(file) });
}

export function useRosterApplyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: { file: ArrayBuffer; expectedRosterVersion: number }) =>
      applyRoster(request.file, request.expectedRosterVersion),
    // An upload can change anyone's availability or expertise: contributors, every
    // task's candidate lists and the activity feed are all out of date.
    onSuccess: () => queryClient.invalidateQueries(),
  });
}
