import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTransactor } from './tx';
import type { Transactor } from './tx';

describe('tx', () => {
  let connection: DatabaseSync;
  let transactor: Transactor;

  function addNote(text: string): void {
    connection.prepare('INSERT INTO notes (text) VALUES (?)').run(text);
  }

  function notes(): unknown[] {
    return connection
      .prepare('SELECT text FROM notes ORDER BY id')
      .all()
      .map((row) => row.text);
  }

  beforeEach(() => {
    connection = new DatabaseSync(':memory:');
    connection.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL)');
    transactor = createTransactor(connection);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    connection.close();
  });

  it('commits what the function wrote and returns its result', () => {
    const result = transactor.tx(() => {
      addNote('kept');
      return 42;
    });

    expect(result).toBe(42);
    expect(notes()).toEqual(['kept']);
  });

  it('rolls back and rethrows when the function throws', () => {
    expect(() =>
      transactor.tx(() => {
        addNote('lost');
        throw new Error('boom');
      }),
    ).toThrow('boom');

    expect(notes()).toEqual([]);
  });

  it('lets a nested tx join the outer transaction instead of beginning its own', () => {
    transactor.tx(() => {
      addNote('outer');
      const inner = transactor.tx(() => {
        addNote('inner');
        return 'joined';
      });
      expect(inner).toBe('joined');
    });

    expect(notes()).toEqual(['outer', 'inner']);
  });

  it('rolls back the work of a nested tx when the outer one fails afterwards', () => {
    expect(() =>
      transactor.tx(() => {
        transactor.tx(() => addNote('inner'));
        throw new Error('outer failed');
      }),
    ).toThrow('outer failed');

    expect(notes()).toEqual([]);
  });

  it('rolls back everything when a nested tx fails, even if its error is swallowed', () => {
    expect(() =>
      transactor.tx(() => {
        addNote('outer');
        try {
          transactor.tx(() => {
            addNote('half-done');
            throw new Error('inner failed');
          });
        } catch {
          // The caller carries on as if nothing happened.
        }
      }),
    ).toThrow('A nested transaction failed');

    expect(notes()).toEqual([]);
  });

  it('refuses an async function and rolls back what it wrote before returning', () => {
    expect(() =>
      transactor.tx(async () => {
        addNote('written before the first await');
      }),
    ).toThrow('transactions must be synchronous');

    expect(notes()).toEqual([]);
  });

  it('starts cleanly again after a rollback', () => {
    expect(() =>
      transactor.tx(() => {
        throw new Error('first attempt');
      }),
    ).toThrow('first attempt');

    transactor.tx(() => addNote('second attempt'));

    expect(notes()).toEqual(['second attempt']);
  });

  describe('afterCommit', () => {
    it('runs effects in order, only once the outermost transaction has committed', () => {
      const log: string[] = [];

      transactor.tx(() => {
        transactor.afterCommit(() => log.push(`first effect sees ${notes().length} note`));
        transactor.tx(() => {
          transactor.afterCommit(() => log.push('second effect'));
        });
        log.push('inner tx returned');
        addNote('written after the effects were queued');
        log.push('outer fn finished');
      });

      expect(log).toEqual([
        'inner tx returned',
        'outer fn finished',
        'first effect sees 1 note',
        'second effect',
      ]);
    });

    it('discards queued effects when the transaction rolls back', () => {
      const effect = vi.fn();

      expect(() =>
        transactor.tx(() => {
          transactor.afterCommit(effect);
          throw new Error('boom');
        }),
      ).toThrow('boom');
      // A later, successful transaction must not run what the failed one queued.
      transactor.tx(() => addNote('unrelated'));

      expect(effect).not.toHaveBeenCalled();
    });

    it('runs a function queued several times in one transaction only once', () => {
      const notify = vi.fn();

      transactor.tx(() => {
        transactor.afterCommit(notify);
        transactor.afterCommit(notify);
        transactor.tx(() => transactor.afterCommit(notify));
      });

      expect(notify).toHaveBeenCalledTimes(1);
    });

    it('runs the same function again for the next transaction', () => {
      const notify = vi.fn();

      transactor.tx(() => transactor.afterCommit(notify));
      transactor.tx(() => transactor.afterCommit(notify));

      expect(notify).toHaveBeenCalledTimes(2);
    });

    it('keeps the commit and the other effects when one effect throws', () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const later = vi.fn();

      const result = transactor.tx(() => {
        addNote('kept');
        transactor.afterCommit(() => {
          throw new Error('effect failed');
        });
        transactor.afterCommit(later);
        return 'done';
      });

      expect(result).toBe('done');
      expect(notes()).toEqual(['kept']);
      expect(later).toHaveBeenCalledTimes(1);
      expect(logged).toHaveBeenCalledTimes(1);
    });

    it('lets an effect open a transaction of its own', () => {
      transactor.tx(() => {
        addNote('first');
        transactor.afterCommit(() => {
          transactor.tx(() => addNote('written by an effect'));
        });
      });

      expect(notes()).toEqual(['first', 'written by an effect']);
    });

    it('refuses to queue an effect outside a transaction', () => {
      expect(() => transactor.afterCommit(() => {})).toThrow('outside a transaction');
    });
  });
});
