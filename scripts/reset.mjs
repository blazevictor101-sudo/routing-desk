// Deletes the local database. The server reseeds on its next start.
// Stop the server first: an open database file cannot be removed on Windows.
import { rmSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = resolve(root, process.env.DB_PATH ?? 'data/routing-desk.db');

let removed = 0;
for (const suffix of ['', '-wal', '-shm', '-journal']) {
  const file = dbPath + suffix;
  if (!existsSync(file)) continue;
  try {
    rmSync(file);
    removed += 1;
  } catch (err) {
    console.error(`Could not remove ${file}: ${err.message}`);
    console.error('Is the server still running? Stop it and run `npm run reset` again.');
    process.exit(1);
  }
}

console.log(
  removed > 0
    ? `Removed ${dbPath}. Seed data will be recreated on the next start.`
    : `Nothing to remove at ${dbPath}.`,
);
