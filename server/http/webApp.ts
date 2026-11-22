import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import type { Hono } from 'hono';

const NOT_BUILT_HINT =
  'The Routing Desk API is running, but the web app has not been built.\n' +
  'Run "npm run build" and restart the server, ' +
  'or run "npm run dev" and open http://localhost:5173.\n';

/**
 * Serves the built web app from the same port as the API (what `npm start` uses).
 * Must be registered after the API routes, which take precedence.
 */
export function serveWebApp(app: Hono, webDistDir: string): void {
  if (!existsSync(join(webDistDir, 'index.html'))) {
    app.get('/', (c) => c.text(NOT_BUILT_HINT));
    return;
  }

  // A request for a file that exists gets that file.
  app.get('*', serveStatic({ root: webDistDir }));
  // Anything else gets the app shell, so reloading the page on any URL still opens the app.
  app.get('*', serveStatic({ root: webDistDir, path: 'index.html' }));
}
