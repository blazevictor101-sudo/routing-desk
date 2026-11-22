/**
 * GET /api/roster.csv — the roster as a file to open in Excel.
 *
 * A snapshot, not a live view: the database stays the only source of truth, and the file
 * comes back in only through a previewed upload.
 */
import type { Hono } from 'hono';
import type { ReadModels } from '../domain/readModels';
import { serializeRosterCsv } from './csv';

export function registerRosterDownload(app: Hono, readModels: ReadModels): void {
  app.get('/api/roster.csv', (c) => {
    const bytes = serializeRosterCsv(readModels.getStateSnapshot().contributors);
    // Copied into a buffer of its own, which is the only kind of byte array a response
    // body accepts; the file is a few hundred bytes.
    return c.body(new Uint8Array(bytes), 200, {
      // The charset is said here as well as by the BOM: browsers go by the header, Excel
      // by the BOM.
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="roster.csv"',
      // Always the roster as it is now, never one a browser kept.
      'Cache-Control': 'no-store',
    });
  });
}
