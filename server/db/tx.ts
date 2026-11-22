/**
 * Transactions for a single synchronous SQLite connection (R4).
 *
 * node:sqlite has no transaction helper and SQLite refuses a BEGIN inside a BEGIN, so
 * this keeps a depth counter: the outermost tx() owns BEGIN / COMMIT / ROLLBACK and a
 * tx() called inside it simply joins. That is what lets the seed wrap many service
 * calls — each one a transaction in its own right — in a single outer transaction.
 */
import type { DatabaseSync } from 'node:sqlite';

export interface Transactor {
  /** Runs fn inside a transaction and returns its result. fn must be synchronous. */
  tx<T>(fn: () => T): T;
  /**
   * Queues a side effect to run once the outermost transaction has committed. If the
   * transaction rolls back, the effect is dropped. Queueing a function that is already
   * queued does nothing, so "notify subscribers" can be asked for by every event in a
   * transaction and still happen once per commit.
   */
  afterCommit(effect: () => void): void;
}

export function createTransactor(connection: DatabaseSync): Transactor {
  let depth = 0;
  // A joined transaction cannot roll back on its own. If one fails and its caller
  // swallows the error, the outer transaction must still not commit the half-done work.
  let innerFailure = false;
  // A Set keeps insertion order and ignores a function it already holds.
  const queuedEffects = new Set<() => void>();

  function runSynchronously<T>(fn: () => T): T {
    const result = fn();
    // A promise would resolve after COMMIT, with its writes outside the transaction.
    if (result instanceof Promise) {
      throw new Error('tx() was given an async function; transactions must be synchronous.');
    }
    return result;
  }

  function join<T>(fn: () => T): T {
    depth += 1;
    try {
      return runSynchronously(fn);
    } catch (error) {
      innerFailure = true;
      throw error;
    } finally {
      depth -= 1;
    }
  }

  function rollback(): void {
    try {
      connection.exec('ROLLBACK');
    } catch {
      // SQLite has already ended the transaction (a failed COMMIT can do that). The
      // error that brought us here is the one worth reporting, not this one.
    }
    queuedEffects.clear();
  }

  function runQueuedEffects(): void {
    const effects = [...queuedEffects];
    queuedEffects.clear();
    for (const effect of effects) {
      try {
        effect();
      } catch (error) {
        // The transaction is already committed; a failing side effect must not make the
        // command that caused it look as if it failed.
        console.error('A post-commit side effect failed:', error);
      }
    }
  }

  function runOutermost<T>(fn: () => T): T {
    // IMMEDIATE takes the write lock up front, so the transaction cannot fail halfway
    // through on a lock upgrade.
    connection.exec('BEGIN IMMEDIATE');
    depth = 1;
    innerFailure = false;
    let result: T;
    try {
      result = runSynchronously(fn);
      if (innerFailure) {
        throw new Error('A nested transaction failed and its error was swallowed; rolling back.');
      }
      connection.exec('COMMIT');
    } catch (error) {
      rollback();
      throw error;
    } finally {
      depth = 0;
    }
    runQueuedEffects();
    return result;
  }

  return {
    tx<T>(fn: () => T): T {
      return depth === 0 ? runOutermost(fn) : join(fn);
    },
    afterCommit(effect) {
      if (depth === 0) {
        throw new Error('afterCommit() was called outside a transaction.');
      }
      queuedEffects.add(effect);
    },
  };
}
