import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** The committed default roster, exactly as the server reads it at first boot. */
export function readDefaultRoster(): Uint8Array {
  return readFileSync(resolve(REPO_ROOT, 'seed/roster.csv'));
}
