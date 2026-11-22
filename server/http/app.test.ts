import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STREAM_PING_INTERVAL_MS } from '../../shared/types';
import type {
  ApiErrorBody,
  ContributorView,
  Id,
  StateSnapshot,
  TaskDetail,
} from '../../shared/types';
import { T0, createTestDesk } from '../testing/desk';
import type { TestDesk } from '../testing/desk';
import { assertInvariants } from '../testing/invariants';
import { createApp } from './app';
import { createChangeFeed } from './changeFeed';
import type { ChangeFeed } from './changeFeed';

/** A directory that does not exist, for an app with no web build to serve. */
const NO_WEB_BUILD = join(tmpdir(), 'routing-desk-test-no-web-build');

/**
 * Reads a JSON response body as the type the test expects. The assertion only spares
 * each test from narrowing `unknown` by hand; the values are still checked with expect().
 */
async function bodyOf<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

describe('HTTP API', () => {
  let desk: TestDesk;
  let changeFeed: ChangeFeed;
  let app: ReturnType<typeof createApp>;
  let ada: Id;
  let ben: Id;

  function send(method: string, path: string, body?: unknown): Promise<Response> {
    return Promise.resolve(
      app.request(path, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  }

  async function createTaskOverHttp(): Promise<TaskDetail> {
    const response = await send('POST', '/api/tasks', {
      title: 'Reconcile the ledger',
      expertise: 'corporate_finance',
      priority: 'normal',
    });
    return bodyOf<TaskDetail>(response);
  }

  beforeEach(() => {
    changeFeed = createChangeFeed();
    desk = createTestDesk(changeFeed.publish);
    app = createApp({
      service: desk.service,
      readModels: desk.readModels,
      changeFeed,
      clock: desk.clock.now,
      webDistDir: NO_WEB_BUILD,
    });
    ada = desk.addContributor('Ada Finch', ['corporate_finance']);
    ben = desk.addContributor('Ben Ortiz', ['corporate_finance']);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    assertInvariants(desk.db);
  });

  it('runs the routine flow: create, engine answers, contributor accepts, operator completes', async () => {
    const created = await send('POST', '/api/tasks', {
      title: '  Reconcile the ledger  ',
      expertise: 'corporate_finance',
      priority: 'high',
    });
    expect(created.status).toBe(201);
    const routing = await bodyOf<TaskDetail>(created);
    expect(routing).toMatchObject({
      title: 'Reconcile the ledger',
      description: '',
      status: 'routing',
      version: 1,
      currentRequest: { attempt: 1, scenario: 'realistic' },
    });

    desk.engineSelects(routing.id, ada);

    const offered = await bodyOf<TaskDetail>(await send('GET', `/api/tasks/${routing.id}`));
    expect(offered).toMatchObject({ status: 'offered', version: 2 });
    const assignmentId = desk.activeAssignmentId(routing.id);

    const accepted = await send('POST', `/api/assignments/${assignmentId}/respond`, {
      response: 'accept',
    });
    expect(accepted.status).toBe(200);
    expect(await bodyOf<TaskDetail>(accepted)).toMatchObject({ status: 'assigned', version: 3 });

    const completed = await send('POST', `/api/tasks/${routing.id}/complete`, {
      expectedVersion: 3,
    });
    expect(completed.status).toBe(200);
    expect(await bodyOf<TaskDetail>(completed)).toMatchObject({ status: 'completed', version: 4 });
  });

  it('returns the whole state from GET /api/state', async () => {
    const task = await createTaskOverHttp();

    const response = await send('GET', '/api/state');

    expect(response.status).toBe(200);
    const snapshot = await bodyOf<StateSnapshot>(response);
    expect(snapshot.serverNow).toBe(T0);
    expect(snapshot.tasks.map((summary) => summary.id)).toEqual([task.id]);
    expect(snapshot.contributors.map((contributor) => contributor.name)).toEqual([
      'Ada Finch',
      'Ben Ortiz',
    ]);
    expect(snapshot.recentEvents).toHaveLength(2);
  });

  it('passes the scenario and the description through on create', async () => {
    const response = await send('POST', '/api/tasks', {
      title: 'Reconcile the ledger',
      description: '  Month-end close.  ',
      expertise: 'corporate_finance',
      priority: 'low',
      scenario: 'never',
    });

    expect(await bodyOf<TaskDetail>(response)).toMatchObject({
      description: 'Month-end close.',
      priority: 'low',
      currentRequest: { scenario: 'never' },
    });
  });

  describe('validation (400)', () => {
    const validTask = { title: 'Reconcile the ledger', expertise: 'corporate_finance', priority: 'normal' };

    it.each([
      ['a title shorter than 3 characters once trimmed', { ...validTask, title: '  ab  ' }, 'title: must be at least 3 characters'],
      ['a title longer than 120 characters', { ...validTask, title: 'x'.repeat(121) }, 'title: must be at most 120 characters'],
      ['a description longer than 2000 characters', { ...validTask, description: 'x'.repeat(2001) }, 'description: must be at most 2000 characters'],
      ['an expertise that does not exist', { ...validTask, expertise: 'astrology' }, 'expertise:'],
      ['a priority that does not exist', { ...validTask, priority: 'urgent' }, 'priority:'],
      ['a scenario that does not exist', { ...validTask, scenario: 'instant' }, 'scenario:'],
      ['a missing title', { expertise: 'corporate_finance', priority: 'normal' }, 'title:'],
    ])('rejects %s', async (_case, body, expectedMessage) => {
      const response = await send('POST', '/api/tasks', body);

      expect(response.status).toBe(400);
      const error = await bodyOf<ApiErrorBody>(response);
      expect(error.error.code).toBe('validation');
      expect(error.error.message).toContain(expectedMessage);
      expect(desk.db.tasks.list()).toEqual([]);
    });

    it('accepts a title of exactly 3 and exactly 120 characters', async () => {
      const shortest = await send('POST', '/api/tasks', { ...validTask, title: 'abc' });
      const longest = await send('POST', '/api/tasks', { ...validTask, title: 'x'.repeat(120) });

      expect(shortest.status).toBe(201);
      expect(longest.status).toBe(201);
    });

    it('rejects a body that is not JSON', async () => {
      const response = await app.request('/api/tasks', { method: 'POST', body: 'title=hello' });

      expect(response.status).toBe(400);
      expect(await bodyOf<ApiErrorBody>(response)).toEqual({
        error: { code: 'validation', message: 'The request body must be JSON.' },
      });
    });

    it('rejects a command without an expected version', async () => {
      const task = await createTaskOverHttp();

      const response = await send('POST', `/api/tasks/${task.id}/cancel`, {});

      expect(response.status).toBe(400);
      expect((await bodyOf<ApiErrorBody>(response)).error.code).toBe('validation');
      expect(desk.detail(task.id).status).toBe('routing');
    });

    it('rejects a response that is not accept, decline or fail', async () => {
      const task = await createTaskOverHttp();
      desk.engineSelects(task.id, ada);

      const response = await send(
        'POST',
        `/api/assignments/${desk.activeAssignmentId(task.id)}/respond`,
        { response: 'maybe' },
      );

      expect(response.status).toBe(400);
      expect(desk.detail(task.id).status).toBe('offered');
    });

    it('rejects an availability that is not a boolean', async () => {
      const response = await send('PATCH', `/api/contributors/${ada}`, { available: 'no' });

      expect(response.status).toBe(400);
    });

    it.each([
      ['no field at all', {}, 'must set available, expertise or both'],
      ['an empty expertise list', { expertise: [] }, 'expertise: must name at least one area'],
      [
        'a repeated area',
        { expertise: ['banking', 'banking'] },
        'expertise: must not repeat an area',
      ],
      ['an unknown area', { expertise: ['banking', 'astrology'] }, 'expertise.1:'],
      ['expertise that is not a list', { expertise: 'banking' }, 'expertise:'],
    ])('rejects a contributor edit with %s', async (_what, body, problem) => {
      const response = await send('PATCH', `/api/contributors/${ada}`, body);

      expect(response.status).toBe(400);
      const error = await bodyOf<ApiErrorBody>(response);
      expect(error.error.code).toBe('validation');
      expect(error.error.message).toContain(problem);
      expect(desk.readModels.getContributor(ada)).toMatchObject({
        available: true,
        expertise: ['corporate_finance'],
      });
    });
  });

  describe('not found (404)', () => {
    it.each([
      ['GET', '/api/tasks/999', undefined],
      ['GET', '/api/tasks/abc', undefined],
      ['GET', '/api/tasks/0', undefined],
      ['POST', '/api/tasks/999/cancel', { expectedVersion: 1 }],
      ['POST', '/api/tasks/999/reroute', { expectedVersion: 1 }],
      ['POST', '/api/assignments/999/respond', { response: 'accept' }],
      ['PATCH', '/api/contributors/999', { available: false }],
      ['GET', '/api/no-such-route', undefined],
      ['DELETE', '/api/tasks/1', undefined],
    ])('%s %s', async (method, path, body) => {
      const response = await send(method, path, body);

      expect(response.status).toBe(404);
      const error = await bodyOf<ApiErrorBody>(response);
      expect(error.error.code).toBe('not_found');
      expect(error.task).toBeUndefined();
    });
  });

  describe('conflicts (409)', () => {
    it('answers version_conflict with the task as it is now', async () => {
      const task = await createTaskOverHttp();
      // The engine answers while the operator still has version 1 on screen.
      desk.engineSelects(task.id, ada);

      const response = await send('POST', `/api/tasks/${task.id}/assign`, {
        expectedVersion: 1,
        contributorId: ben,
      });

      expect(response.status).toBe(409);
      const error = await bodyOf<ApiErrorBody>(response);
      expect(error.error.code).toBe('version_conflict');
      expect(error.task).toMatchObject({
        id: task.id,
        status: 'offered',
        version: 2,
        currentAssignment: { contributorName: 'Ada Finch' },
      });
      expect(error.task).toEqual(desk.detail(task.id));
    });

    it('answers invalid_state, with the task, when the command is not allowed in its state', async () => {
      const task = await createTaskOverHttp();

      const response = await send('POST', `/api/tasks/${task.id}/complete`, {
        expectedVersion: 1,
      });

      expect(response.status).toBe(409);
      const error = await bodyOf<ApiErrorBody>(response);
      expect(error.error).toEqual({
        code: 'invalid_state',
        message: 'T-1 cannot be marked completed: it is still being routed.',
      });
      expect(error.task).toMatchObject({ id: task.id, status: 'routing', version: 1 });
    });

    it('answers invalid_state when a re-route would strand the current assignee', async () => {
      desk.service.setContributorAvailability(ben, false);
      const task = await createTaskOverHttp();
      desk.engineSelects(task.id, ada);

      const response = await send('POST', `/api/tasks/${task.id}/reroute`, {
        expectedVersion: 2,
      });

      expect(response.status).toBe(409);
      const error = await bodyOf<ApiErrorBody>(response);
      expect(error.error.code).toBe('invalid_state');
      expect(error.task).toMatchObject({ status: 'offered', version: 2 });
    });

    it('answers invalid_state when an offer that is no longer open is answered', async () => {
      const task = await createTaskOverHttp();
      desk.engineSelects(task.id, ada);
      const assignmentId = desk.activeAssignmentId(task.id);
      desk.service.cancelTask(task.id, 2);

      const response = await send('POST', `/api/assignments/${assignmentId}/respond`, {
        response: 'accept',
      });

      expect(response.status).toBe(409);
      expect((await bodyOf<ApiErrorBody>(response)).error.code).toBe('invalid_state');
    });
  });

  describe('operator commands', () => {
    it('re-routes with the scenario it was given', async () => {
      const task = await createTaskOverHttp();

      const response = await send('POST', `/api/tasks/${task.id}/reroute`, {
        expectedVersion: 1,
        scenario: 'quick_match',
      });

      expect(response.status).toBe(200);
      expect(await bodyOf<TaskDetail>(response)).toMatchObject({
        status: 'routing',
        version: 2,
        currentRequest: { attempt: 2, scenario: 'quick_match' },
      });
    });

    it('never inherits the scenario of the previous attempt on re-route', async () => {
      const created = await send('POST', '/api/tasks', {
        title: 'Reconcile the ledger',
        expertise: 'corporate_finance',
        priority: 'normal',
        scenario: 'never',
      });
      const task = await bodyOf<TaskDetail>(created);

      const response = await send('POST', `/api/tasks/${task.id}/reroute`, { expectedVersion: 1 });

      expect(await bodyOf<TaskDetail>(response)).toMatchObject({
        currentRequest: { attempt: 2, scenario: 'realistic' },
      });
    });

    it('offers a task to a chosen contributor', async () => {
      const task = await createTaskOverHttp();

      const response = await send('POST', `/api/tasks/${task.id}/assign`, {
        expectedVersion: 1,
        contributorId: ben,
      });

      expect(response.status).toBe(200);
      expect(await bodyOf<TaskDetail>(response)).toMatchObject({
        status: 'offered',
        currentAssignment: { contributorName: 'Ben Ortiz', source: 'operator' },
      });
    });

    it('cancels a task', async () => {
      const task = await createTaskOverHttp();

      const response = await send('POST', `/api/tasks/${task.id}/cancel`, { expectedVersion: 1 });

      expect(response.status).toBe(200);
      expect(await bodyOf<TaskDetail>(response)).toMatchObject({ status: 'cancelled', version: 2 });
    });

    it('records a decline with its reason, and treats a blank reason as none', async () => {
      const first = await createTaskOverHttp();
      desk.engineSelects(first.id, ada);
      const second = await createTaskOverHttp();
      desk.engineSelects(second.id, ben);

      const withReason = await send(
        'POST',
        `/api/assignments/${desk.activeAssignmentId(first.id)}/respond`,
        { response: 'decline', reason: '  Too busy  ' },
      );
      const blankReason = await send(
        'POST',
        `/api/assignments/${desk.activeAssignmentId(second.id)}/respond`,
        { response: 'decline', reason: '   ' },
      );

      expect(await bodyOf<TaskDetail>(withReason)).toMatchObject({
        status: 'needs_attention',
        attentionDetail: 'Declined by Ada Finch — "Too busy"',
      });
      expect(await bodyOf<TaskDetail>(blankReason)).toMatchObject({
        attentionDetail: 'Declined by Ben Ortiz — no reason given',
      });
    });

    it('changes a contributor’s availability and returns the contributor', async () => {
      const response = await send('PATCH', `/api/contributors/${ada}`, { available: false });

      expect(response.status).toBe(200);
      expect(await bodyOf<ContributorView>(response)).toEqual({
        id: ada,
        name: 'Ada Finch',
        expertise: ['corporate_finance'],
        available: false,
        activeLoad: 0,
        activeTasks: [],
      });
    });

    it('changes a contributor’s expertise and returns the contributor', async () => {
      const response = await send('PATCH', `/api/contributors/${ada}`, {
        expertise: ['financial_engineering', 'corporate_finance'],
      });

      expect(response.status).toBe(200);
      expect(await bodyOf<ContributorView>(response)).toMatchObject({
        id: ada,
        available: true,
        expertise: ['corporate_finance', 'financial_engineering'],
      });
      const state = await bodyOf<StateSnapshot>(await send('GET', '/api/state'));
      expect(state.recentEvents[0]).toMatchObject({
        type: 'contributor.expertise_changed',
        taskId: null,
        data: { contributorId: ada, added: ['financial_engineering'], removed: [] },
      });
    });
  });

  it('answers a bug with a bare 500 and logs it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(desk.readModels, 'getStateSnapshot').mockImplementation(() => {
      throw new Error('a bug');
    });

    const response = await send('GET', '/api/state');

    expect(response.status).toBe(500);
    expect(await response.text()).toBe('Internal Server Error');
    expect(logged).toHaveBeenCalledTimes(1);
  });

  describe('GET /api/stream', () => {
    async function nextChunk(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
      const { value } = await reader.read();
      return new TextDecoder().decode(value);
    }

    afterEach(() => {
      vi.useRealTimers();
    });

    it('says hello, then sends exactly one change per commit and a ping event every 5 seconds', async () => {
      // Fake timers only so the ping can be made to fire; it also serves as a
      // marker that nothing else was sent in between.
      vi.useFakeTimers();
      const response = await app.request('/api/stream');
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('text/event-stream');
      if (!response.body) throw new Error('The stream response has no body.');
      const reader = response.body.getReader();

      expect(await nextChunk(reader)).toBe(`event: hello\ndata: {"serverNow":${T0}}\n\n`);

      // One commit that wrote two events (created, routing started) is one change: what
      // follows it on the stream is the ping, not a second change.
      const taskId = desk.createTask();
      expect(await nextChunk(reader)).toBe('event: change\ndata: \n\n');
      await vi.advanceTimersByTimeAsync(STREAM_PING_INTERVAL_MS);
      expect(await nextChunk(reader)).toBe('event: ping\ndata: \n\n');

      // A refused command commits nothing, so nothing is sent for it.
      expect(() => desk.service.cancelTask(taskId, 99)).toThrow();
      await vi.advanceTimersByTimeAsync(STREAM_PING_INTERVAL_MS);
      expect(await nextChunk(reader)).toBe('event: ping\ndata: \n\n');

      await reader.cancel();
    });

    it('refuses anything but GET without opening a stream', async () => {
      // A HEAD response has no body to cancel, so a stream opened for one would never close.
      const head = await app.request('/api/stream', { method: 'HEAD' });
      const post = await app.request('/api/stream', { method: 'POST' });

      expect(head.status).toBe(404);
      expect(post.status).toBe(404);
      expect(changeFeed.subscriberCount).toBe(0);
    });

    it('stops listening for changes when the client goes away', async () => {
      const response = await app.request('/api/stream');
      if (!response.body) throw new Error('The stream response has no body.');
      const reader = response.body.getReader();
      await nextChunk(reader);
      expect(changeFeed.subscriberCount).toBe(1);

      await reader.cancel();

      await vi.waitFor(() => expect(changeFeed.subscriberCount).toBe(0));
    });

    it('tells every open stream about a change', async () => {
      const first = await app.request('/api/stream');
      const second = await app.request('/api/stream');
      if (!first.body || !second.body) throw new Error('A stream response has no body.');
      const readers = [first.body.getReader(), second.body.getReader()];
      for (const reader of readers) await nextChunk(reader);

      desk.createTask();

      for (const reader of readers) {
        expect(await nextChunk(reader)).toBe('event: change\ndata: \n\n');
        await reader.cancel();
      }
      await vi.waitFor(() => expect(changeFeed.subscriberCount).toBe(0));
    });
  });

  describe('the web app', () => {
    let webDistDir: string;

    beforeEach(() => {
      webDistDir = mkdtempSync(join(tmpdir(), 'routing-desk-test-web-'));
    });

    afterEach(() => {
      rmSync(webDistDir, { recursive: true, force: true });
    });

    function appServing(directory: string): ReturnType<typeof createApp> {
      return createApp({
        service: desk.service,
        readModels: desk.readModels,
        changeFeed,
        clock: desk.clock.now,
        webDistDir: directory,
      });
    }

    it('explains how to get the web app when it has not been built', async () => {
      const response = await appServing(webDistDir).request('/');

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/plain');
      expect(await response.text()).toContain('npm run build');
    });

    it('serves the built files, and index.html for any other page', async () => {
      mkdirSync(join(webDistDir, 'assets'));
      writeFileSync(join(webDistDir, 'index.html'), '<!doctype html><title>Routing Desk</title>');
      writeFileSync(join(webDistDir, 'assets', 'app.js'), 'console.log("app");');
      const built = appServing(webDistDir);

      const root = await built.request('/');
      const asset = await built.request('/assets/app.js');
      const deepLink = await built.request('/some/page');

      expect(await root.text()).toContain('<title>Routing Desk</title>');
      expect(root.headers.get('content-type')).toContain('text/html');
      expect(await asset.text()).toBe('console.log("app");');
      expect(asset.headers.get('content-type')).toContain('javascript');
      expect(await deepLink.text()).toContain('<title>Routing Desk</title>');
    });

    it('still answers the API, and unknown API paths as API errors, when the web app is built', async () => {
      writeFileSync(join(webDistDir, 'index.html'), '<!doctype html><title>Routing Desk</title>');
      const built = appServing(webDistDir);

      const state = await built.request('/api/state');
      const unknown = await built.request('/api/no-such-route');

      expect(state.headers.get('content-type')).toContain('application/json');
      expect(unknown.status).toBe(404);
      expect((await bodyOf<ApiErrorBody>(unknown)).error.code).toBe('not_found');
    });
  });
});
