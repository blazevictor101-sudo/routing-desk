/**
 * Typed readers for result rows.
 *
 * node:sqlite types every column as "number, bigint, string, bytes or null". These
 * readers narrow one column to what the schema says it holds and fail loudly when it
 * does not, so a mapper and the schema cannot drift apart silently — and no mapper needs
 * a type assertion.
 */
import type { SQLOutputValue } from 'node:sqlite';
import type { ZodType } from 'zod';

export type Row = Record<string, SQLOutputValue>;

function unexpected(column: string, value: SQLOutputValue | undefined, expected: string): Error {
  return new Error(`Column "${column}" should hold ${expected} but holds ${String(value)}.`);
}

export function readNumber(row: Row, column: string): number {
  const value = row[column];
  if (typeof value !== 'number') throw unexpected(column, value, 'a number');
  return value;
}

export function readNullableNumber(row: Row, column: string): number | null {
  return row[column] === null ? null : readNumber(row, column);
}

export function readString(row: Row, column: string): string {
  const value = row[column];
  if (typeof value !== 'string') throw unexpected(column, value, 'text');
  return value;
}

export function readNullableString(row: Row, column: string): string | null {
  return row[column] === null ? null : readString(row, column);
}

/** SQLite has no boolean type; the schema stores 0 or 1. */
export function readBoolean(row: Row, column: string): boolean {
  return readNumber(row, column) === 1;
}

/** Narrows a TEXT column to one of the values its CHECK constraint allows. */
export function readOneOf<T extends string>(row: Row, column: string, allowed: readonly T[]): T {
  const value = readString(row, column);
  const match = allowed.find((candidate) => candidate === value);
  if (match === undefined) throw unexpected(column, value, `one of ${allowed.join(', ')}`);
  return match;
}

export function readNullableOneOf<T extends string>(
  row: Row,
  column: string,
  allowed: readonly T[],
): T | null {
  return row[column] === null ? null : readOneOf(row, column, allowed);
}

/**
 * JSON comes back from SQLite as a string. It is parsed against a schema rather than
 * trusted, for the same reason as the readers above.
 */
export function readJson<T>(row: Row, column: string, schema: ZodType<T>): T {
  const parsed: unknown = JSON.parse(readString(row, column));
  return schema.parse(parsed);
}

export function readNullableJson<T>(row: Row, column: string, schema: ZodType<T>): T | null {
  return row[column] === null ? null : readJson(row, column, schema);
}
