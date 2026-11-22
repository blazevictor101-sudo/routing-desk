/**
 * Entry point. It does one thing before anything else is loaded: check the Node version.
 *
 * The server uses node:sqlite, which older Node versions do not have. A static import
 * would fail before any code here ran, with a module-not-found stack trace instead of an
 * explanation — so the real program is imported dynamically, after the check.
 */
const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);

if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`Routing Desk needs Node 22.13 or newer; this is Node ${process.versions.node}.`);
  process.exit(1);
}

const { main } = await import('./main');
main();

// This file has no static imports, so TypeScript would treat it as a script, where
// top-level await is not allowed. An empty export makes it a module.
export {};
