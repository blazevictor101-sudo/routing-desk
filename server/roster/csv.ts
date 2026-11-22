/**
 * The contributor roster as a CSV file that operators edit in Excel.
 *
 * Both directions are pure — bytes in, rows or errors out, and back again — so nothing here
 * knows about the database. What an uploaded roster means for the contributors already
 * stored is the caller's decision.
 *
 * The parser forgives everything Excel does to a file on the way through (encoding,
 * delimiter, line endings, stray empty rows and columns) and nothing about the values
 * themselves: a cell that is silently misread changes who gets offered work.
 */
import { EXPERTISE_AREAS, EXPERTISE_LABELS } from '../../shared/types';
import type { Expertise, RosterError } from '../../shared/types';

export interface RosterRow {
  /** 1-based, as Excel shows it; the header is row 1. */
  rowNumber: number;
  /** Null when the id cell is blank: a new contributor. */
  id: number | null;
  name: string;
  available: boolean;
  /** In EXPERTISE_AREAS order, whatever order the file's columns are in. */
  expertise: Expertise[];
}

export type ParseResult = { ok: true; rows: RosterRow[] } | { ok: false; errors: RosterError[] };

export interface RosterRecord {
  id: number;
  name: string;
  available: boolean;
  expertise: readonly Expertise[];
}

const MAX_BYTES = 1_048_576;
const MAX_DATA_ROWS = 5_000;
const MAX_NAME_LENGTH = 80;

// ---------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------

interface Column {
  /** What serialize writes in the header row, and what error messages call the column. */
  title: string;
}

interface AreaColumn extends Column {
  area: Expertise;
}

const ID: Column = { title: 'id' };
const NAME: Column = { title: 'name' };
const AVAILABLE: Column = { title: 'available' };

// Derived from the shared vocabulary, so changing the list of areas changes the file format
// with it and nothing here needs to be touched.
const AREA_COLUMNS: readonly AreaColumn[] = EXPERTISE_AREAS.map((area) => ({
  title: EXPERTISE_LABELS[area],
  area,
}));

const COLUMNS: readonly Column[] = [ID, NAME, AVAILABLE, ...AREA_COLUMNS];

/**
 * Every spelling accepted in the header row, lower-cased, and the column it means.
 * Titles are claimed before keys so that a file this module wrote always reads back, even
 * if one area's key happens to spell another area's label.
 */
function headerSpellings(): Map<string, Column> {
  const spellings = new Map<string, Column>();
  const claim = (spelling: string, column: Column): void => {
    const key = spelling.trim().toLowerCase();
    if (!spellings.has(key)) spellings.set(key, column);
  };
  for (const column of COLUMNS) claim(column.title, column);
  for (const column of AREA_COLUMNS) claim(column.area, column);
  return spellings;
}

const HEADER_SPELLINGS = headerSpellings();

// Excel writes a boolean cell as TRUE / FALSE and people type the rest.
const YES_WORDS: ReadonlySet<string> = new Set(['yes', 'y', 'true', '1']);
const NO_WORDS: ReadonlySet<string> = new Set(['no', 'n', 'false', '0']);

// ---------------------------------------------------------------------------
// Bytes → text → rows of cells
// ---------------------------------------------------------------------------

/**
 * Excel writes either "CSV UTF-8" (which starts with a BOM) or plain "CSV", which on
 * Windows is windows-1252. Strict UTF-8 has to be tried first: windows-1252 accepts any
 * bytes at all, so it can only ever be the fallback, while accented windows-1252 text is
 * almost never valid UTF-8 by accident.
 *
 * Null when the file announces UTF-8 with a BOM and then is not: guessing another
 * encoding there would import garbled names without a word.
 */
function decode(bytes: Uint8Array): string | null {
  try {
    // Also drops the BOM, which would otherwise glue itself to the first header cell.
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    const hasBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
    return hasBom ? null : new TextDecoder('windows-1252').decode(bytes);
  }
}

type Delimiter = ',' | ';';

/**
 * Excel separates cells with the machine's regional "list separator", which is a semicolon
 * wherever the comma is the decimal mark. The header is the one line whose contents are
 * predictable, so it decides: semicolons and no commas means semicolon. Separators inside
 * quotes do not count — there they are part of a column's name.
 */
function detectDelimiter(text: string): Delimiter {
  let inQuotes = false;
  let sawSemicolon = false;
  let headerStarted = false;
  for (const char of text) {
    // A doubled quote toggles twice, which leaves the state where it should be.
    if (char === '"') inQuotes = !inQuotes;
    else if (inQuotes) continue;
    else if (char === ',') return ',';
    else if (char === ';') sawSemicolon = true;
    // Blank lines above the header are skipped, as they are when the rows are read.
    else if ((char === '\n' || char === '\r') && headerStarted) break;
    if (char.trim() !== '') headerStarted = true;
  }
  return sawSemicolon ? ';' : ',';
}

interface RawRow {
  rowNumber: number;
  /** Trimmed. May be shorter or longer than the header. */
  cells: string[];
}

type SplitResult = { ok: true; rows: RawRow[] } | { ok: false; openQuoteRow: number };

/**
 * RFC 4180, read leniently. Rows are numbered per record rather than per line of text —
 * a quoted cell may contain line breaks, and Excel still shows it as one row — and blank
 * rows are dropped but still counted, so the numbers match what the operator sees.
 */
function splitRows(text: string, delimiter: Delimiter): SplitResult {
  const rows: RawRow[] = [];
  let cells: string[] = [];
  let cell = '';
  let inQuotes = false;
  let rowNumber = 1;

  const endCell = (): void => {
    cells.push(cell.trim());
    cell = '';
  };
  const endRow = (): void => {
    endCell();
    if (cells.some((value) => value !== '')) rows.push({ rowNumber, cells });
    cells = [];
    rowNumber += 1;
  };

  for (let at = 0; at < text.length; at += 1) {
    const char = text.charAt(at);
    if (inQuotes) {
      if (char !== '"') cell += char;
      else if (text.charAt(at + 1) === '"') {
        cell += '"';
        at += 1;
      } else inQuotes = false;
    } else if (char === '"' && cell.trim() === '') {
      // A quote opens a quoted cell only at the cell's start. Spaces before it are allowed
      // because hand-edited files put one after each comma, and cells are trimmed anyway.
      cell = '';
      inQuotes = true;
    } else if (char === delimiter) endCell();
    else if (char === '\n') endRow();
    else if (char === '\r') {
      // CRLF is one line ending; a bare CR is what Excel's "CSV (Macintosh)" writes.
      if (text.charAt(at + 1) === '\n') at += 1;
      endRow();
    } else cell += char;
  }

  // The quote swallowed the rest of the file, so nothing from this row on can be trusted.
  if (inQuotes) return { ok: false, openQuoteRow: rowNumber };
  // The last row need not end with a line break.
  if (cell !== '' || cells.length > 0) endRow();
  return { ok: true, rows };
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

/** A cell's contents, quoted for a message. Cut short: one misplaced quote can pull whole rows into a cell. */
function shown(value: string): string {
  const oneLine = value.replace(/\s+/g, ' ');
  return oneLine.length > 40 ? `"${oneLine.slice(0, 40)}…"` : `"${oneLine}"`;
}

/** 0 → A, 26 → AA: Excel's name for a column, for cells that have no header to go by. */
function columnLetter(index: number): string {
  let letters = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

function fileProblem(message: string): ParseResult {
  return { ok: false, errors: [{ row: null, column: null, message }] };
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

interface Layout {
  /** Where each column sits in this file. Complete: every column in COLUMNS has an entry. */
  positions: ReadonlyMap<Column, number>;
  /** The cell positions that sit under a header. */
  named: ReadonlySet<number>;
}

type HeaderResult = { ok: true; layout: Layout } | { ok: false; errors: RosterError[] };

function readHeader(header: RawRow): HeaderResult {
  const errors: RosterError[] = [];
  const report = (column: string, message: string): void => {
    errors.push({ row: header.rowNumber, column, message });
  };
  const positions = new Map<Column, number>();

  header.cells.forEach((cell, index) => {
    // A column with no header is tolerated here (Excel leaves empty ones behind) and
    // policed per row instead, where a value in it would otherwise be lost.
    if (cell === '') return;
    const column = HEADER_SPELLINGS.get(cell.toLowerCase());
    if (column === undefined) {
      const expected = COLUMNS.map((known) => known.title).join(', ');
      report(cell, `${shown(cell)} is not a roster column. Remove it, or rename it to one of: ${expected}.`);
      return;
    }
    const first = positions.get(column);
    if (first !== undefined) {
      report(
        column.title,
        `The "${column.title}" column appears more than once (columns ${columnLetter(first)} and ${columnLetter(index)}). Remove one of them.`,
      );
      return;
    }
    positions.set(column, index);
  });

  for (const column of COLUMNS) {
    if (!positions.has(column)) {
      report(column.title, `The "${column.title}" column is missing. Add it to the header row.`);
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, layout: { positions, named: new Set(positions.values()) } };
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

/** What a cell reader returns once it has reported the cell as unusable. */
const INVALID = Symbol('invalid');
type Invalid = typeof INVALID;

type Report = (column: string | null, message: string) => void;

/** First row on which each id and each name was seen, for naming it in a duplicate error. */
interface Seen {
  ids: Map<number, number>;
  names: Map<string, number>;
}

function readId(
  cell: string,
  rowNumber: number,
  seenIds: Map<number, number>,
  report: Report,
): number | null | Invalid {
  if (cell === '') return null;
  const id = /^\d+$/.test(cell) ? Number(cell) : Number.NaN;
  if (!Number.isSafeInteger(id) || id < 1) {
    report(
      ID.title,
      `${shown(cell)} is not a valid id. Use a positive whole number, or leave it blank for a new contributor.`,
    );
    return INVALID;
  }
  const earlierRow = seenIds.get(id);
  if (earlierRow !== undefined) {
    report(ID.title, `Id ${id} is already used on row ${earlierRow}. Give each contributor a different id.`);
    return INVALID;
  }
  seenIds.set(id, rowNumber);
  return id;
}

function readName(
  cell: string,
  rowNumber: number,
  seenNames: Map<string, number>,
  report: Report,
): string | Invalid {
  if (cell === '') {
    report(NAME.title, 'The name is blank. Every contributor needs a name.');
    return INVALID;
  }
  let usable = true;
  // The roster is downloaded and opened in a spreadsheet, which runs a cell that starts
  // with one of these as a formula. Names only ever enter through this parser (uploads and
  // the seed file), so refusing them here keeps one out of every later download.
  if (/^[=+\-@]/.test(cell)) {
    report(
      NAME.title,
      'Names cannot start with =, +, - or @, because a spreadsheet would read them as a formula.',
    );
    usable = false;
  }
  if (cell.length > MAX_NAME_LENGTH) {
    report(
      NAME.title,
      `The name is ${cell.length} characters long. Shorten it to ${MAX_NAME_LENGTH} characters or fewer.`,
    );
    usable = false;
  }
  // Operators tell contributors apart by name alone, so "ana ruiz" and "Ana Ruiz" collide.
  const key = cell.toLowerCase();
  const earlierRow = seenNames.get(key);
  if (earlierRow !== undefined) {
    report(
      NAME.title,
      `The name ${shown(cell)} is already used on row ${earlierRow}. Give each contributor a different name.`,
    );
    usable = false;
  } else {
    seenNames.set(key, rowNumber);
  }
  return usable ? cell : INVALID;
}

function readAvailable(cell: string, report: Report): boolean | Invalid {
  const word = cell.toLowerCase();
  if (YES_WORDS.has(word)) return true;
  if (NO_WORDS.has(word)) return false;
  // Blank is not read as "no": taking someone out of routing should be a deliberate act.
  report(
    AVAILABLE.title,
    cell === ''
      ? 'Available is blank. Use yes or no.'
      : `${shown(cell)} is not a valid value for available. Use yes or no.`,
  );
  return INVALID;
}

function readExpertise(cellUnder: (column: Column) => string, report: Report): Expertise[] | Invalid {
  const expertise: Expertise[] = [];
  let readable = true;
  // Walking AREA_COLUMNS rather than the file's columns is what puts the result in
  // EXPERTISE_AREAS order.
  for (const column of AREA_COLUMNS) {
    const cell = cellUnder(column);
    const word = cell.toLowerCase();
    if (word === 'x' || YES_WORDS.has(word)) expertise.push(column.area);
    else if (word !== '' && !NO_WORDS.has(word)) {
      report(
        column.title,
        `${shown(cell)} is not a valid value for ${column.title}. Use x, or leave the cell blank.`,
      );
      readable = false;
    }
  }
  // Beside a cell we could not read, "no areas" would be a guess, so it is not said.
  if (!readable) return INVALID;
  if (expertise.length === 0) {
    report(
      null,
      'Every contributor needs at least one area of expertise. Put an x under at least one area.',
    );
    return INVALID;
  }
  return expertise;
}

/**
 * A value under no header would otherwise vanish without a word — and an x typed one
 * column too far to the right is exactly the slip that would cost someone an area.
 */
function reportStrayCells(raw: RawRow, layout: Layout, report: Report): boolean {
  let found = false;
  raw.cells.forEach((cell, index) => {
    if (cell === '' || layout.named.has(index)) return;
    report(
      null,
      `Column ${columnLetter(index)} has no header but holds ${shown(cell)}. Remove the value, or move it under the right header.`,
    );
    found = true;
  });
  return found;
}

/** Null when the row had errors; they have been added to `errors`. */
function readRow(raw: RawRow, layout: Layout, seen: Seen, errors: RosterError[]): RosterRow | null {
  const report: Report = (column, message) => {
    errors.push({ row: raw.rowNumber, column, message });
  };
  // Excel drops trailing empty cells from short rows, so a missing cell is a blank one.
  const cellUnder = (column: Column): string => {
    const index = layout.positions.get(column);
    return index === undefined ? '' : (raw.cells[index] ?? '');
  };

  // Every reader runs even after one has failed: the operator should get the whole list
  // in one upload, not one error per attempt.
  const id = readId(cellUnder(ID), raw.rowNumber, seen.ids, report);
  const name = readName(cellUnder(NAME), raw.rowNumber, seen.names, report);
  const available = readAvailable(cellUnder(AVAILABLE), report);
  const expertise = readExpertise(cellUnder, report);
  const hasStrayCells = reportStrayCells(raw, layout, report);

  if (id === INVALID || name === INVALID || available === INVALID || expertise === INVALID) {
    return null;
  }
  if (hasStrayCells) return null;
  return { rowNumber: raw.rowNumber, id, name, available, expertise };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function parseRosterCsv(bytes: Uint8Array): ParseResult {
  // Before decoding, so an oversized upload costs nothing.
  if (bytes.byteLength > MAX_BYTES) {
    return fileProblem(
      'The file is larger than 1 MB. Check that it is the roster file, and remove any unused rows or columns.',
    );
  }

  const text = decode(bytes);
  if (text === null) {
    return fileProblem(
      'The file is marked as UTF-8 but is not valid UTF-8. Open it in Excel and save it again as "CSV UTF-8 (Comma delimited)".',
    );
  }

  const split = splitRows(text, detectDelimiter(text));
  if (!split.ok) {
    return {
      ok: false,
      errors: [
        {
          row: split.openQuoteRow,
          column: null,
          message:
            'A quotation mark (") opened on this row is never closed. Close it or remove it, then upload the file again.',
        },
      ],
    };
  }

  const [header, ...dataRows] = split.rows;
  if (header === undefined) {
    return fileProblem('The file is empty. It needs a header row and at least one contributor.');
  }
  // Before the header and the rows are looked at: past this size the file is not a roster
  // we would accept, however well formed it is.
  if (dataRows.length > MAX_DATA_ROWS) {
    const count = dataRows.length.toLocaleString('en-US');
    const limit = MAX_DATA_ROWS.toLocaleString('en-US');
    return fileProblem(
      `The file has ${count} contributors and a roster can hold at most ${limit}. Remove some rows and upload it again.`,
    );
  }

  // With the columns in doubt, every row would fail for the same reason; say it once.
  const headerResult = readHeader(header);
  if (!headerResult.ok) return headerResult;
  if (dataRows.length === 0) return fileProblem('The file has no contributors.');

  const errors: RosterError[] = [];
  const seen: Seen = { ids: new Map(), names: new Map() };
  const rows = dataRows.flatMap((raw) => {
    const row = readRow(raw, headerResult.layout, seen, errors);
    return row === null ? [] : [row];
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, rows };
}

/** RFC 4180: quote a field only when it could otherwise be mistaken for structure. */
function quoteIfNeeded(field: string): string {
  return /[",\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field;
}

export function serializeRosterCsv(records: readonly RosterRecord[]): Uint8Array {
  const table: string[][] = [
    COLUMNS.map((column) => column.title),
    ...records.map((record) => [
      String(record.id),
      record.name,
      record.available ? 'yes' : 'no',
      ...AREA_COLUMNS.map((column) => (record.expertise.includes(column.area) ? 'x' : '')),
    ]),
  ];
  const text = table.map((fields) => `${fields.map(quoteIfNeeded).join(',')}\r\n`).join('');
  // Without a BOM Excel reads the file in the machine's ANSI code page and garbles every
  // accented name; CRLF is what it writes itself, so a re-saved file does not change shape.
  return new TextEncoder().encode(`﻿${text}`);
}
