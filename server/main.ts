/**
 * Boot (DESIGN.md section 6). Wires the pieces together and starts listening.
 *
 * The order matters: open the database, bind the port, and only then — inside the
 * listening callback — seed or reconcile. The port is the single-writer lock (R4): a
 * second server started by mistake fails to bind and exits before it has written
 * anything, instead of marking the first server's in-flight requests as lost.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRequestListener } from '@hono/node-server';
import type { Clock } from './clock';
import { openDatabase } from './db/database';
import { createReadModels } from './domain/readModels';
import { createRoutingService } from './domain/service';
import { SimulatedEngine } from './engine/simulated';
import { createApp } from './http/app';
import { createChangeFeed } from './http/changeFeed';
import { InvalidRosterFile, seedDatabase } from './seed/seed';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Committed, and outside data/ (which is not): the roster an empty database starts with.
const DEFAULT_ROSTER_PATH = resolve(REPO_ROOT, 'seed/roster.csv');
// Loopback only: this is a local console with no authentication.
const HOST = '127.0.0.1';
const DEFAULT_PORT = 3001;

/**
 * API_PORT, deliberately not PORT. Launchers and hosting tools set PORT to the port they
 * expect the *web* page on; in development that is Vite's, and a server that honoured
 * it would bind Vite's port while the dev proxy looked for it on 3001. vite.config.ts
 * reads the same variable, so the two cannot disagree.
 */
function readPort(): number {
  const text = process.env.API_PORT;
  if (text === undefined) return DEFAULT_PORT;

  const port = Number(text);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    console.error(`API_PORT must be a whole number between 1 and 65535, but it is "${text}".`);
    process.exit(1);
  }
  return port;
}

function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

export function main(): void {
  const port = readPort();
  // A relative DB_PATH is resolved against the repository, not the directory the server
  // was started from — the same rule scripts/reset.mjs uses to find the file.
  const databasePath = resolve(REPO_ROOT, process.env.DB_PATH ?? 'data/routing-desk.db');
  mkdirSync(dirname(databasePath), { recursive: true });

  const db = openDatabase(databasePath);
  const clock: Clock = Date.now;
  const changeFeed = createChangeFeed();
  const engine = new SimulatedEngine((contributorId) =>
    db.assignments.countActiveForContributor(contributorId),
  );
  const service = createRoutingService({ db, clock, engine, publish: changeFeed.publish });
  const readModels = createReadModels({ db, clock });
  const app = createApp({
    service,
    readModels,
    changeFeed,
    clock,
    webDistDir: resolve(REPO_ROOT, 'web/dist'),
  });

  function readDefaultRoster(): Uint8Array {
    try {
      return readFileSync(DEFAULT_ROSTER_PATH);
    } catch {
      throw new InvalidRosterFile([
        { row: null, column: null, message: `${DEFAULT_ROSTER_PATH} could not be read.` },
      ]);
    }
  }

  function seed(): string {
    const taskCount = seedDatabase({
      db,
      liveService: service,
      bootTime: clock(),
      rosterCsv: readDefaultRoster(),
    });
    return `seeded ${countOf(taskCount, 'task')}`;
  }

  function reconcile(): string {
    const { reissued, withoutCandidates } = service.reconcileAfterRestart();
    const summary = `re-issued ${countOf(reissued, 'routing request')} after restart`;
    return withoutCandidates === 0
      ? summary
      : `${summary}; ${countOf(withoutCandidates, 'task')} had no one left to route to`;
  }

  const server = createServer(getRequestListener(app.fetch));

  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use — is another Routing Desk server running?`);
    } else {
      console.error('The server could not start:', error);
    }
    db.close();
    process.exit(1);
  });

  server.listen(port, HOST, () => {
    // Either, never both: an empty database is seeded, an existing one is reconciled.
    // Both are synchronous, so no request is served before this callback returns.
    try {
      const whatHappened = db.contributors.count() === 0 ? seed() : reconcile();
      console.log(`Routing Desk is listening on http://${HOST}:${port} — ${whatHappened}.`);
    } catch (error) {
      if (!(error instanceof InvalidRosterFile)) throw error;
      // Someone edited the default roster into a file the parser refuses. That is theirs to
      // fix, so they get the parser's errors and no stack trace. The seed rolled back, so
      // the database is still empty and the next start seeds again.
      console.error(error.message);
      console.error(`Fix ${DEFAULT_ROSTER_PATH} and start the server again.`);
      server.close();
      server.closeAllConnections();
      db.close();
      process.exit(1);
    }
  });

  function shutDown(): void {
    server.close(() => db.close());
    // Event streams never finish on their own, so close() alone would wait on them forever.
    server.closeAllConnections();
  }

  // `once`: a second Ctrl+C while shutting down falls through to Node's default and exits.
  process.once('SIGINT', shutDown);
  process.once('SIGTERM', shutDown);
}
