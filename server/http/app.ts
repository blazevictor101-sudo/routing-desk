/**
 * The HTTP API (DESIGN.md section 7). A factory, so tests can drive it with
 * app.request(...) and never open a socket.
 *
 * Handlers are deliberately thin: parse, call one synchronous service function, return
 * the updated view. The only `await` in any handler is reading the request body, so a
 * command runs to completion without anything else interleaving (R4).
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { z } from 'zod';
import { taskRef } from '../../shared/format';
import type {
  ApiErrorBody,
  ApiErrorCode,
  ContributorView,
  Id,
  TaskDetail,
} from '../../shared/types';
import type { Clock } from '../clock';
import { DomainError } from '../domain/errors';
import type { ReadModels } from '../domain/readModels';
import type { RoutingService } from '../domain/service';
import { registerRosterDownload } from '../roster/download';
import { registerRosterUpload } from '../roster/upload';
import {
  assignTaskBody,
  createTaskBody,
  rerouteTaskBody,
  respondToAssignmentBody,
  updateContributorBody,
  versionOnlyBody,
} from './bodies';
import type { ChangeFeed } from './changeFeed';
import { runEventStream } from './stream';
import { serveWebApp } from './webApp';

export interface AppDependencies {
  service: RoutingService;
  readModels: ReadModels;
  changeFeed: ChangeFeed;
  clock: Clock;
  /** Where the built web app would be. It is served from here if it has been built. */
  webDistDir: string;
}

const STATUS_BY_ERROR_CODE: Record<ApiErrorCode, 400 | 404 | 409> = {
  validation: 400,
  not_found: 404,
  version_conflict: 409,
  invalid_state: 409,
};

/** An id in a URL. Anything that is not a positive whole number cannot name a row. */
function parseId(text: string, what: string): Id {
  if (!/^[1-9]\d*$/.test(text)) {
    throw new DomainError('not_found', `There is no ${what} "${text}".`);
  }
  return Number(text);
}

async function readBody<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  let json: unknown;
  try {
    json = await c.req.json();
  } catch {
    throw new DomainError('validation', 'The request body must be JSON.');
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) =>
      issue.path.length === 0 ? issue.message : `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new DomainError('validation', problems.join('; '));
  }
  return parsed.data;
}

export function createApp(dependencies: AppDependencies): Hono {
  const { service, readModels, changeFeed, clock, webDistDir } = dependencies;
  const app = new Hono();

  function taskDetail(taskId: Id): TaskDetail {
    const detail = readModels.getTaskDetail(taskId);
    if (!detail) throw new DomainError('not_found', `There is no task ${taskRef(taskId)}.`);
    return detail;
  }

  function contributorView(contributorId: Id): ContributorView {
    const contributor = readModels.getContributor(contributorId);
    if (!contributor) {
      throw new DomainError('not_found', `There is no contributor ${contributorId}.`);
    }
    return contributor;
  }

  // -- reads -----------------------------------------------------------------

  app.get('/api/state', (c) => c.json(readModels.getStateSnapshot()));

  app.get('/api/tasks/:id', (c) => c.json(taskDetail(parseId(c.req.param('id'), 'task'))));

  app.get('/api/stream', (c) => {
    // Hono answers HEAD with the GET handler and drops the body. For a stream that would
    // subscribe to the change feed with nobody ever reading, so nothing would end it.
    if (c.req.method !== 'GET') {
      throw new DomainError('not_found', `There is no API route ${c.req.method} ${c.req.path}.`);
    }
    return streamSSE(c, (stream) => runEventStream(stream, changeFeed, clock));
  });

  // -- operator commands -------------------------------------------------------
  // Each returns the updated task, which the client writes straight into its cache so a
  // quick second action does not conflict with the operator's own previous click.

  app.post('/api/tasks', async (c) => {
    const body = await readBody(c, createTaskBody);
    const taskId = service.createTask({
      title: body.title,
      description: body.description,
      expertise: body.expertise,
      priority: body.priority,
      scenario: body.scenario,
    });
    return c.json(taskDetail(taskId), 201);
  });

  app.post('/api/tasks/:id/reroute', async (c) => {
    const taskId = parseId(c.req.param('id'), 'task');
    const body = await readBody(c, rerouteTaskBody);
    service.rerouteTask(taskId, body.expectedVersion, body.scenario);
    return c.json(taskDetail(taskId));
  });

  app.post('/api/tasks/:id/assign', async (c) => {
    const taskId = parseId(c.req.param('id'), 'task');
    const body = await readBody(c, assignTaskBody);
    service.offerTask(taskId, body.expectedVersion, body.contributorId);
    return c.json(taskDetail(taskId));
  });

  app.post('/api/tasks/:id/cancel', async (c) => {
    const taskId = parseId(c.req.param('id'), 'task');
    const body = await readBody(c, versionOnlyBody);
    service.cancelTask(taskId, body.expectedVersion);
    return c.json(taskDetail(taskId));
  });

  app.post('/api/tasks/:id/complete', async (c) => {
    const taskId = parseId(c.req.param('id'), 'task');
    const body = await readBody(c, versionOnlyBody);
    service.completeTask(taskId, body.expectedVersion);
    return c.json(taskDetail(taskId));
  });

  app.patch('/api/contributors/:id', async (c) => {
    const contributorId = parseId(c.req.param('id'), 'contributor');
    const body = await readBody(c, updateContributorBody);
    service.updateContributor(contributorId, body);
    return c.json(contributorView(contributorId));
  });

  // -- simulation --------------------------------------------------------------
  // Stands in for the contributor responding; there is no contributor-facing app.

  app.post('/api/assignments/:id/respond', async (c) => {
    const assignmentId = parseId(c.req.param('id'), 'assignment');
    const body = await readBody(c, respondToAssignmentBody);
    // A blank reason is the same as none.
    const reason = body.reason ? body.reason : null;
    const taskId = service.respondToAssignment(assignmentId, body.response, reason);
    return c.json(taskDetail(taskId));
  });

  // -- roster CSV round trip (server/roster) -------------------------------------

  registerRosterDownload(app, readModels);
  registerRosterUpload(app, { service, readModels });

  // -- everything else ---------------------------------------------------------

  // Registered after the real routes: an unknown /api path is an API error in the API's
  // own format, not the web app's index.html.
  app.all('/api/*', (c) => {
    throw new DomainError('not_found', `There is no API route ${c.req.method} ${c.req.path}.`);
  });

  serveWebApp(app, webDistDir);

  app.onError((error, c) => {
    if (!(error instanceof DomainError)) {
      // A bug, not a refusal. The contract has no error code for it, so it is logged
      // here and the client gets a bare 500.
      console.error(error);
      return c.text('Internal Server Error', 500);
    }

    const body: ApiErrorBody = { error: { code: error.code, message: error.message } };
    // A refused task command carries the task as it is now, so the client can show what
    // changed without a second request.
    const currentTask = error.taskId === null ? undefined : readModels.getTaskDetail(error.taskId);
    if (currentTask) body.task = currentTask;
    return c.json(body, STATUS_BY_ERROR_CODE[error.code]);
  });

  return app;
}
