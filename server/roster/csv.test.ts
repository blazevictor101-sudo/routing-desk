import { describe, expect, it } from 'vitest';
import { EXPERTISE_AREAS, EXPERTISE_LABELS } from '../../shared/types';
import type { Expertise, RosterError } from '../../shared/types';
import { parseRosterCsv, serializeRosterCsv } from './csv';
import type { ParseResult, RosterRecord, RosterRow } from './csv';

// Every fixture is built from the shared vocabulary, never from literal area names, so
// these tests keep passing when the list of areas changes.
const ALL_AREAS: readonly Expertise[] = EXPERTISE_AREAS;
const FIRST_AREA: Expertise = EXPERTISE_AREAS[0];
const LAST_AREA: Expertise = ALL_AREAS[ALL_AREAS.length - 1] ?? FIRST_AREA;
const FIRST_LABEL = EXPERTISE_LABELS[FIRST_AREA];
const LAST_LABEL = EXPERTISE_LABELS[LAST_AREA];
const LABELS = ALL_AREAS.map((area) => EXPERTISE_LABELS[area]);
const HEADER: readonly string[] = ['id', 'name', 'available', ...LABELS];

type Cells = readonly string[];

/** The area cells of one row, in header order, with `mark` under each of the given areas. */
function marks(areas: readonly Expertise[], mark = 'x'): string[] {
  return ALL_AREAS.map((area) => (areas.includes(area) ? mark : ''));
}

/** One data row in header order. */
function row(
  id: string,
  name: string,
  available: string,
  areas: readonly Expertise[] = [FIRST_AREA],
): string[] {
  return [id, name, available, ...marks(areas)];
}

/** File text for a table, quoting as a spreadsheet would (either delimiter, to be safe with any label). */
function csv(table: readonly Cells[], { delimiter = ',', eol = '\r\n' } = {}): string {
  const quote = (cell: string): string =>
    /[",;\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
  return table.map((cells) => cells.map(quote).join(delimiter) + eol).join('');
}

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

const parseText = (text: string): ParseResult => parseRosterCsv(utf8(text));

/** Parses HEADER followed by the given data rows. */
const parseRows = (...dataRows: Cells[]): ParseResult => parseText(csv([HEADER, ...dataRows]));

function rowsOf(result: ParseResult): RosterRow[] {
  if (!result.ok) throw new Error(`Expected rows, got errors: ${JSON.stringify(result.errors)}`);
  return result.rows;
}

function errorsOf(result: ParseResult): RosterError[] {
  if (result.ok) throw new Error(`Expected errors, got rows: ${JSON.stringify(result.rows)}`);
  return result.errors;
}

/** Where each error points, without its wording. */
const locations = (errors: readonly RosterError[]): Array<[number | null, string | null]> =>
  errors.map((error) => [error.row, error.column]);

const asRecord = (parsed: RosterRow): RosterRecord => ({
  id: parsed.id ?? Number.NaN,
  name: parsed.name,
  available: parsed.available,
  expertise: parsed.expertise,
});

describe('parseRosterCsv', () => {
  describe('files as Excel writes them', () => {
    it('returns the same records that serializeRosterCsv was given', () => {
      const records: RosterRecord[] = [
        { id: 12, name: 'Tomás Herrera', available: true, expertise: [...ALL_AREAS] },
        { id: 3, name: 'Lindqvist, Sofia', available: false, expertise: [FIRST_AREA] },
        { id: 7, name: 'Wanjiru "WJ" Kamau', available: true, expertise: [LAST_AREA] },
      ];

      const rows = rowsOf(parseRosterCsv(serializeRosterCsv(records)));

      expect(rows.map(asRecord)).toEqual(records);
      expect(rows.map((parsed) => parsed.rowNumber)).toEqual([2, 3, 4]);
    });

    it('reads a file that starts with a UTF-8 BOM', () => {
      const text = csv([HEADER, row('1', 'Ana Ruiz', 'yes')]);

      const rows = rowsOf(parseRosterCsv(Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8(text)])));

      expect(rows).toEqual([
        { rowNumber: 2, id: 1, name: 'Ana Ruiz', available: true, expertise: [FIRST_AREA] },
      ]);
    });

    it.each([
      ['CRLF', '\r\n'],
      ['LF', '\n'],
      ['bare CR', '\r'],
    ])('reads %s line endings', (_name, eol) => {
      const table = [HEADER, row('1', 'Ana Ruiz', 'yes'), row('2', 'Bo Chen', 'no', [LAST_AREA])];

      const rows = rowsOf(parseText(csv(table, { eol })));

      expect(rows.map((parsed) => [parsed.rowNumber, parsed.name])).toEqual([
        [2, 'Ana Ruiz'],
        [3, 'Bo Chen'],
      ]);
    });

    it('reads a last row that has no line ending', () => {
      const text = csv([HEADER, row('1', 'Ana Ruiz', 'yes')]).trimEnd();

      expect(rowsOf(parseText(text))).toHaveLength(1);
    });

    it('decodes a windows-1252 file, so "Tomás" stays "Tomás"', () => {
      // The header uses area keys because they are ASCII whatever the labels become, which
      // lets every byte of this file be spelled out by hand.
      const ascii = (text: string): number[] => Array.from(text, (char) => char.charCodeAt(0));
      const bytes = Uint8Array.from([
        ...ascii(`id,name,available,${ALL_AREAS.join(',')}\r\n`),
        ...ascii('1,Tom'),
        0xe1, // á in windows-1252; on its own it is not valid UTF-8
        ...ascii(`s,yes,${marks([FIRST_AREA]).join(',')}\r\n`),
      ]);

      expect(rowsOf(parseRosterCsv(bytes)).map((parsed) => parsed.name)).toEqual(['Tomás']);
    });

    it('decodes a UTF-8 file without a BOM, so "Tomás" stays "Tomás"', () => {
      const rows = rowsOf(parseRows(row('1', 'Tomás', 'yes')));

      expect(rows.map((parsed) => parsed.name)).toEqual(['Tomás']);
    });

    it('rejects a file that announces UTF-8 with a BOM but is not valid UTF-8', () => {
      const text = csv([HEADER, row('1', 'Ana Ruiz', 'yes')]);
      const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8(text), 0xe1]);

      const errors = errorsOf(parseRosterCsv(bytes));

      expect(locations(errors)).toEqual([[null, null]]);
      expect(errors[0]?.message).toContain('UTF-8');
    });

    it('reads a semicolon-delimited file, where a comma is just part of a name', () => {
      const text =
        csv([HEADER], { delimiter: ';' }) + `4;Ruiz, Ana;yes;${marks([LAST_AREA]).join(';')}\r\n`;

      expect(rowsOf(parseText(text))).toEqual([
        { rowNumber: 2, id: 4, name: 'Ruiz, Ana', available: true, expertise: [LAST_AREA] },
      ]);
    });

    it('keeps a comma that is inside a quoted name', () => {
      const text = csv([HEADER]) + `1,"Ruiz, Ana",yes,${marks([FIRST_AREA]).join(',')}\r\n`;

      expect(rowsOf(parseText(text)).map((parsed) => parsed.name)).toEqual(['Ruiz, Ana']);
    });

    it('reads a doubled quote inside a quoted name as one quote', () => {
      const text = csv([HEADER]) + `1,"Ana ""Annie"" Ruiz",yes,${marks([FIRST_AREA]).join(',')}\r\n`;

      expect(rowsOf(parseText(text)).map((parsed) => parsed.name)).toEqual(['Ana "Annie" Ruiz']);
    });

    it('counts a quoted cell with a line break as one row, as Excel does', () => {
      const text =
        csv([HEADER]) +
        `1,"Ana\r\nRuiz",yes,${marks([FIRST_AREA]).join(',')}\r\n` +
        csv([row('2', 'Bo Chen', 'yes')]);

      expect(rowsOf(parseText(text)).map((parsed) => [parsed.rowNumber, parsed.name])).toEqual([
        [2, 'Ana\r\nRuiz'],
        [3, 'Bo Chen'],
      ]);
    });

    it('accepts header columns in any order and any case, and still returns areas in EXPERTISE_AREAS order', () => {
      const reversed = (cells: Cells): string[] => [...cells].reverse();
      const table = [
        reversed(HEADER).map((title) => title.toUpperCase()),
        reversed(row('1', 'Ana Ruiz', 'no', [...ALL_AREAS])),
        reversed(row('2', 'Bo Chen', 'yes', [FIRST_AREA])),
      ];

      expect(rowsOf(parseText(csv(table)))).toEqual([
        { rowNumber: 2, id: 1, name: 'Ana Ruiz', available: false, expertise: [...ALL_AREAS] },
        { rowNumber: 3, id: 2, name: 'Bo Chen', available: true, expertise: [FIRST_AREA] },
      ]);
    });

    it('accepts area keys as headers in place of labels', () => {
      const table = [['id', 'name', 'available', ...ALL_AREAS], row('1', 'Ana Ruiz', 'yes', [LAST_AREA])];

      expect(rowsOf(parseText(csv(table))).map((parsed) => parsed.expertise)).toEqual([[LAST_AREA]]);
    });

    it('ignores empty rows and empty trailing columns, and keeps the row numbers Excel shows', () => {
      const blank = HEADER.map(() => '');
      const table = [
        [...HEADER, '', ''],
        [...row('1', 'Ana Ruiz', 'yes'), '', ''],
        [...blank, '', ''],
        [...row('2', 'Bo Chen', 'yes'), '', ''],
        [...blank, '', ''],
      ];

      const rows = rowsOf(parseText(`${csv(table)}\r\n   \r\n\r\n`));

      expect(rows.map((parsed) => [parsed.rowNumber, parsed.name])).toEqual([
        [2, 'Ana Ruiz'],
        [4, 'Bo Chen'],
      ]);
    });

    it('trims every cell, quoted or not', () => {
      const table = [
        HEADER.map((title) => `  ${title} `),
        row(' 5 ', '  Ana Ruiz  ', ' YES ').map((cell) => `${cell} `),
      ];
      const text = csv(table) + `6, "  Bo Chen  " ,no,${marks([FIRST_AREA]).join(',')}\r\n`;

      expect(rowsOf(parseText(text)).map(asRecord)).toEqual([
        { id: 5, name: 'Ana Ruiz', available: true, expertise: [FIRST_AREA] },
        { id: 6, name: 'Bo Chen', available: false, expertise: [FIRST_AREA] },
      ]);
    });

    it('treats a row that stops short of the last columns as blank there', () => {
      const short = ['1', 'Ana Ruiz', 'yes', 'x'];

      expect(rowsOf(parseText(csv([HEADER, short]))).map((parsed) => parsed.expertise)).toEqual([
        [FIRST_AREA],
      ]);
    });
  });

  describe('header', () => {
    it('reports an unknown column by name', () => {
      const table = [[...HEADER, 'Shoe size'], [...row('1', 'Ana Ruiz', 'yes'), '42']];

      const errors = errorsOf(parseText(csv(table)));

      expect(locations(errors)).toEqual([[1, 'Shoe size']]);
      expect(errors[0]?.message).toContain('"Shoe size" is not a roster column.');
    });

    it('reports a missing area column by its label', () => {
      const withoutLast = (cells: Cells): string[] => cells.slice(0, -1);
      const table = [withoutLast(HEADER), withoutLast(row('1', 'Ana Ruiz', 'yes'))];

      const errors = errorsOf(parseText(csv(table)));

      expect(locations(errors)).toEqual([[1, LAST_LABEL]]);
      expect(errors[0]?.message).toBe(`The "${LAST_LABEL}" column is missing. Add it to the header row.`);
    });

    it('reports missing id, name and available columns by name', () => {
      const table = [LABELS, marks([FIRST_AREA])];

      expect(locations(errorsOf(parseText(csv(table))))).toEqual([
        [1, 'id'],
        [1, 'name'],
        [1, 'available'],
      ]);
    });

    it('reports a duplicated column by name, however the second one is spelled', () => {
      const table = [
        [...HEADER, FIRST_LABEL.toUpperCase(), FIRST_AREA],
        [...row('1', 'Ana Ruiz', 'yes'), '', ''],
      ];

      const errors = errorsOf(parseText(csv(table)));

      expect(locations(errors)).toEqual([
        [1, FIRST_LABEL],
        [1, FIRST_LABEL],
      ]);
      expect(errors[0]?.message).toContain(`The "${FIRST_LABEL}" column appears more than once`);
    });

    it('reports every header problem at once and does not go on to the rows', () => {
      const table = [
        ['id', 'id', 'name', 'Shoe size', ...LABELS],
        ['not a number', '', '', '', ...marks([])],
      ];

      expect(locations(errorsOf(parseText(csv(table))))).toEqual([
        [1, 'id'],
        [1, 'Shoe size'],
        [1, 'available'],
      ]);
    });
  });

  describe('rows', () => {
    it('reads a blank id as null, meaning a new contributor', () => {
      const rows = rowsOf(parseRows(row('', 'Ana Ruiz', 'yes'), row('', 'Bo Chen', 'yes')));

      expect(rows.map((parsed) => parsed.id)).toEqual([null, null]);
    });

    it.each(['abc', '0', '-3', '1.5', '7a'])('rejects %j as an id', (id) => {
      const errors = errorsOf(parseRows(row(id, 'Ana Ruiz', 'yes')));

      expect(locations(errors)).toEqual([[2, 'id']]);
      expect(errors[0]?.message).toBe(
        `"${id}" is not a valid id. Use a positive whole number, or leave it blank for a new contributor.`,
      );
    });

    it('rejects an id used twice, on the later row, naming the earlier row', () => {
      const errors = errorsOf(
        parseRows(row('7', 'Ana Ruiz', 'yes'), row('8', 'Bo Chen', 'yes'), row('7', 'Cy Diaz', 'yes')),
      );

      expect(locations(errors)).toEqual([[4, 'id']]);
      expect(errors[0]?.message).toContain('Id 7 is already used on row 2.');
    });

    it('rejects a blank name', () => {
      const errors = errorsOf(parseRows(row('1', '   ', 'yes')));

      expect(locations(errors)).toEqual([[2, 'name']]);
    });

    it.each(['=', '+', '-', '@'])(
      'rejects a name that starts with %s, which a spreadsheet would read as a formula',
      (sign) => {
        // The roster is downloaded and opened in Excel, and names only ever enter through
        // this parser, so refusing them here is what keeps a formula out of the download.
        const errors = errorsOf(
          parseRows(row('1', `  ${sign}HYPERLINK("http://example.test")`, 'yes'), row('2', 'Ada Finch', 'yes')),
        );

        expect(locations(errors)).toEqual([[2, 'name']]);
        expect(errors[0]?.message).toBe(
          'Names cannot start with =, +, - or @, because a spreadsheet would read them as a formula.',
        );
      },
    );

    it('accepts a name with one of those signs anywhere but the start', () => {
      expect(rowsOf(parseRows(row('1', 'Anne-Marie O+Neil @ Desk = 2', 'yes')))[0]?.name).toBe(
        'Anne-Marie O+Neil @ Desk = 2',
      );
    });

    it('accepts a name of 80 characters and rejects one of 81', () => {
      expect(rowsOf(parseRows(row('1', 'n'.repeat(80), 'yes')))).toHaveLength(1);

      const errors = errorsOf(parseRows(row('1', 'n'.repeat(81), 'yes')));

      expect(locations(errors)).toEqual([[2, 'name']]);
      expect(errors[0]?.message).toContain('81 characters long');
    });

    it('rejects a name used twice in different case, on the later row, naming the earlier row', () => {
      const errors = errorsOf(
        parseRows(row('1', 'Ana Ruiz', 'yes'), row('2', 'Bo Chen', 'yes'), row('3', ' ANA RUIZ ', 'no')),
      );

      expect(locations(errors)).toEqual([[4, 'name']]);
      expect(errors[0]?.message).toContain('"ANA RUIZ" is already used on row 2.');
    });

    it.each([
      ['yes', true],
      ['Y', true],
      ['TRUE', true],
      ['1', true],
      ['no', false],
      ['N', false],
      ['False', false],
      ['0', false],
    ])('reads available %j as %j', (cell, expected) => {
      expect(rowsOf(parseRows(row('1', 'Ana Ruiz', cell))).map((parsed) => parsed.available)).toEqual([
        expected,
      ]);
    });

    it('rejects a blank available rather than guessing', () => {
      const errors = errorsOf(parseRows(row('1', 'Ana Ruiz', '')));

      expect(errors).toEqual([
        { row: 2, column: 'available', message: 'Available is blank. Use yes or no.' },
      ]);
    });

    it('rejects an unrecognised available, saying what is accepted', () => {
      const errors = errorsOf(parseRows(row('1', 'Ana Ruiz', 'mabye')));

      expect(errors).toEqual([
        {
          row: 2,
          column: 'available',
          message: '"mabye" is not a valid value for available. Use yes or no.',
        },
      ]);
    });

    it.each(['x', 'X', 'yes', 'Y', '1', 'true'])('reads an area cell of %j as having the area', (mark) => {
      const cells = ['1', 'Ana Ruiz', 'yes', ...marks([LAST_AREA], mark)];

      expect(rowsOf(parseRows(cells)).map((parsed) => parsed.expertise)).toEqual([[LAST_AREA]]);
    });

    it.each(['', 'no', 'N', '0', 'false'])('reads an area cell of %j as not having the area', (mark) => {
      // The first area is marked so the row stays valid; every other area carries the cell under test.
      const areaCells = ALL_AREAS.map((area) => (area === FIRST_AREA ? 'x' : mark));

      const rows = rowsOf(parseRows(['1', 'Ana Ruiz', 'yes', ...areaCells]));

      expect(rows.map((parsed) => parsed.expertise)).toEqual([[FIRST_AREA]]);
    });

    it('rejects an unrecognised area cell, naming the column by its label', () => {
      const cells = ['1', 'Ana Ruiz', 'yes', ...marks([FIRST_AREA], 'maybe')];

      expect(errorsOf(parseRows(cells))).toEqual([
        {
          row: 2,
          column: FIRST_LABEL,
          message: `"maybe" is not a valid value for ${FIRST_LABEL}. Use x, or leave the cell blank.`,
        },
      ]);
    });

    it('rejects a row with no areas', () => {
      const errors = errorsOf(parseRows(row('1', 'Ana Ruiz', 'yes', [])));

      expect(locations(errors)).toEqual([[2, null]]);
      expect(errors[0]?.message).toContain('Every contributor needs at least one area of expertise.');
    });

    it('rejects a value in a column that has no header, rather than dropping it', () => {
      const errors = errorsOf(parseRows([...row('1', 'Ana Ruiz', 'yes'), '', 'x']));

      expect(locations(errors)).toEqual([[2, null]]);
      expect(errors[0]?.message).toContain('has no header but holds "x"');
    });

    it('reports every error from several bad rows, in row order', () => {
      const errors = errorsOf(
        parseRows(
          row('1', 'Ana Ruiz', 'yes'),
          row('zero', 'Bo Chen', 'perhaps'),
          row('3', 'Cy Diaz', 'no'),
          row('4', '', 'yes'),
          row('1', 'ana ruiz', 'yes', []),
        ),
      );

      expect(locations(errors)).toEqual([
        [3, 'id'],
        [3, 'available'],
        [5, 'name'],
        [6, 'id'],
        [6, 'name'],
        [6, null],
      ]);
      // Complete sentences, since the UI shows them as they are.
      for (const error of errors) expect(error.message).toMatch(/^["A-Z].*\.$/);
    });
  });

  describe('structure and bounds', () => {
    it('reports an unterminated quote on the row where it opened, and nothing else', () => {
      const text =
        csv([HEADER, row('1', 'Ana Ruiz', 'yes')]) +
        `2,"Bo Chen,yes,${marks([FIRST_AREA]).join(',')}\r\n` +
        csv([row('3', 'Cy Diaz', 'mabye')]);

      const errors = errorsOf(parseText(text));

      expect(locations(errors)).toEqual([[3, null]]);
      expect(errors[0]?.message).toContain('never closed');
    });

    it.each([
      ['no bytes at all', ''],
      ['only blank lines', '\r\n  \r\n,,,\r\n'],
    ])('rejects an empty file (%s)', (_name, text) => {
      const errors = errorsOf(parseText(text));

      expect(locations(errors)).toEqual([[null, null]]);
      expect(errors[0]?.message).toContain('The file is empty.');
    });

    it('rejects a file that has a header and no contributors', () => {
      expect(errorsOf(parseText(csv([HEADER])))).toEqual([
        { row: null, column: null, message: 'The file has no contributors.' },
      ]);
    });

    it('rejects a file over 1 MB without parsing it', () => {
      // Not a roster at all: had it been parsed, the complaint would be about the header.
      const errors = errorsOf(parseRosterCsv(new Uint8Array(1_048_577).fill(0x78)));

      expect(locations(errors)).toEqual([[null, null]]);
      expect(errors[0]?.message).toContain('larger than 1 MB');
    });

    it('accepts a file of exactly 1 MB', () => {
      const text = csv([HEADER, row('1', 'Ana Ruiz', 'yes')]);
      const bytes = new Uint8Array(1_048_576).fill(0x0a); // padded out with empty lines
      bytes.set(utf8(text));

      expect(rowsOf(parseRosterCsv(bytes))).toHaveLength(1);
    });

    it('rejects more than 5,000 rows without parsing them', () => {
      // Every row is invalid, so parsing them would produce thousands of errors, not one.
      const dataRows = Array.from({ length: 5_001 }, () => row('x', '', 'mabye', []));

      const errors = errorsOf(parseRows(...dataRows));

      expect(locations(errors)).toEqual([[null, null]]);
      expect(errors[0]?.message).toContain('5,001 contributors');
      expect(errors[0]?.message).toContain('at most 5,000');
    });

    it('accepts exactly 5,000 rows', () => {
      const dataRows = Array.from({ length: 5_000 }, (_, at) =>
        row(String(at + 1), `Contributor ${at + 1}`, 'yes'),
      );

      expect(rowsOf(parseRows(...dataRows))).toHaveLength(5_000);
    });
  });
});

describe('serializeRosterCsv', () => {
  const decoded = (bytes: Uint8Array): string =>
    new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);

  /** The file's lines, without the BOM and the final (empty) piece after the trailing CRLF. */
  const linesOf = (records: readonly RosterRecord[]): string[] =>
    decoded(serializeRosterCsv(records)).slice(1).split('\r\n').slice(0, -1);

  const record = (overrides: Partial<RosterRecord>): RosterRecord => ({
    id: 1,
    name: 'Ana Ruiz',
    available: true,
    expertise: [FIRST_AREA],
    ...overrides,
  });

  it('starts with a UTF-8 BOM so Excel reads accented names correctly', () => {
    const bytes = serializeRosterCsv([record({ name: 'Tomás' })]);

    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(decoded(bytes)).toContain('Tomás');
  });

  it('ends every line, including the last, with CRLF', () => {
    const text = decoded(serializeRosterCsv([record({ id: 1 }), record({ id: 2, name: 'Bo Chen' })]));

    expect(text.endsWith('\r\n')).toBe(true);
    expect(text.split('\r\n')).toHaveLength(4); // header, two records, and nothing after the last CRLF
    expect(text.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
  });

  it('writes id, name, available and then each area label as the header', () => {
    const rfc4180 = (field: string): string =>
      /[",\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field;

    expect(linesOf([])).toEqual([HEADER.map(rfc4180).join(',')]);
  });

  it('writes one row per record in the order given, with yes/no and x/empty cells', () => {
    const lines = linesOf([
      record({ id: 9, name: 'Ana Ruiz', available: false, expertise: [LAST_AREA] }),
      record({ id: 2, name: 'Bo Chen', available: true, expertise: [...ALL_AREAS].reverse() }),
    ]);

    expect(lines.slice(1)).toEqual([
      ['9', 'Ana Ruiz', 'no', ...marks([LAST_AREA])].join(','),
      ['2', 'Bo Chen', 'yes', ...marks([...ALL_AREAS])].join(','),
    ]);
  });

  it.each([
    ['a comma', 'Ruiz, Ana', '"Ruiz, Ana"'],
    ['a quote', 'Ana "Annie" Ruiz', '"Ana ""Annie"" Ruiz"'],
    ['a line feed', 'Ana\nRuiz', '"Ana\nRuiz"'],
    ['a carriage return', 'Ana\rRuiz', '"Ana\rRuiz"'],
  ])('quotes a name containing %s', (_what, name, written) => {
    const text = decoded(serializeRosterCsv([record({ name })]));

    expect(text).toContain(`\r\n1,${written},yes,`);
  });

  it('leaves a name unquoted when nothing in it needs quoting', () => {
    expect(linesOf([record({ name: "Seán O'Brien; Jr" })])[1]).toMatch(/^1,Seán O'Brien; Jr,yes,/);
  });
});
