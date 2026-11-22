/**
 * Uploading a roster: POST /api/roster/preview, then POST /api/roster/apply with the same
 * file. Both take the raw file bytes as the body — the parser has to see bytes to tell
 * UTF-8 from what Excel writes on Windows.
 *
 * The preview writes nothing. The apply is conditional on the roster version the preview
 * reported, exactly as a task command is conditional on the task's version, and is all or
 * nothing: one error anywhere in the file and no contributor changes.
 */
import type { Context, Hono } from 'hono';
import type { ApiErrorBody, RosterApplyResult, RosterPreview } from '../../shared/types';
import { DomainError } from '../domain/errors';
import type { ReadModels } from '../domain/readModels';
import type { RoutingService } from '../domain/service';
import { parseRosterCsv } from './csv';
import { planRoster } from './plan';
import type { RosterPlan } from './plan';

export interface RosterUploadDependencies {
  service: RoutingService;
  readModels: ReadModels;
}

export function registerRosterUpload(app: Hono, dependencies: RosterUploadDependencies): void {
  const { service, readModels } = dependencies;

  /**
   * Parse, then plan against the roster as it is at this moment. Nothing awaits between
   * here and the import that uses the plan, so the two see the same roster.
   */
  async function planFromBody(c: Context): Promise<RosterPlan> {
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const parsed = parseRosterCsv(bytes);
    if (!parsed.ok) {
      return {
        summary: { added: 0, changed: 0, markedUnavailable: 0, unchanged: 0 },
        changes: [],
        steps: [],
        errors: parsed.errors,
      };
    }
    return planRoster(parsed.rows, readModels.getStateSnapshot().contributors);
  }

  app.post('/api/roster/preview', async (c) => {
    const plan = await planFromBody(c);
    // A file with errors is still a successful preview: the errors are what it shows.
    const preview: RosterPreview = {
      rosterVersion: readModels.getRosterVersion(),
      summary: plan.summary,
      changes: plan.changes,
      errors: plan.errors,
    };
    return c.json(preview);
  });

  app.post('/api/roster/apply', async (c) => {
    const expected = c.req.query('expectedRosterVersion');
    if (expected === undefined || !/^\d+$/.test(expected)) {
      throw new DomainError(
        'validation',
        'expectedRosterVersion: must be the rosterVersion the preview returned',
      );
    }

    const plan = await planFromBody(c);
    try {
      const result: RosterApplyResult = service.importRoster(plan, Number(expected));
      return c.json(result);
    } catch (error) {
      // The service decides the order: the roster version first, the file's errors second.
      // So a stale preview is answered "preview again" even when the roster change is the
      // very thing that made the file invalid — those would be errors the operator was
      // never shown. Only a refusal for the file's own errors gets the list attached.
      if (error instanceof DomainError && error.code === 'validation' && plan.errors.length > 0) {
        const body: ApiErrorBody = {
          error: { code: 'validation', message: error.message },
          rosterErrors: plan.errors,
        };
        return c.json(body, 400);
      }
      throw error;
    }
  });
}
