/**
 * CSV parsing. Pure — no I/O, no Prisma, no React (CLAUDE.md §6).
 *
 * Deliberately hand-written rather than a dependency. HR will paste this out of
 * Excel, which means quoted fields containing commas, embedded newlines inside
 * quotes, doubled quotes for a literal one, and a BOM at the start — the four
 * things a naive `split(',')` gets wrong and that a bulk import of 200 staff
 * would get wrong silently.
 */

export interface CsvRow {
  /** 1-based, counting the header. What the person sees in Excel. */
  readonly lineNumber: number;
  readonly values: readonly string[];
}

export interface ParsedCsv {
  readonly headers: readonly string[];
  readonly rows: readonly CsvRow[];
}

/**
 * Splits CSV text into fields, honouring RFC 4180 quoting.
 *
 * Accepts both CRLF and LF, and strips a UTF-8 BOM: Excel on Windows writes
 * both, and a BOM left in place turns the first column name into something that
 * looks identical on screen and never matches.
 */
export function parseCsv(text: string): ParsedCsv {
  const input = text.replace(/^\uFEFF/, '');

  const lines: string[][] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];

    if (inQuotes) {
      if (char === '"') {
        // A doubled quote inside a quoted field is one literal quote.
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      lines.push(row);
      row = [];
      field = '';
    } else if (char === '\r') {
      // Swallowed; the \n that follows ends the row.
    } else {
      field += char;
    }
  }

  // A file that does not end in a newline still has a final row.
  if (field !== '' || row.length > 0) {
    row.push(field);
    lines.push(row);
  }

  const nonEmpty = lines.filter((line) => line.some((value) => value.trim() !== ''));
  const [headerLine, ...dataLines] = nonEmpty;

  return {
    headers: (headerLine ?? []).map((header) => header.trim()),
    rows: dataLines.map((values, index) => ({
      lineNumber: index + 2,
      values: values.map((value) => value.trim()),
    })),
  };
}

/** Maps a row onto its headers. Missing trailing columns read as empty. */
export function toRecord(headers: readonly string[], row: CsvRow): Record<string, string> {
  const record: Record<string, string> = {};
  for (const [index, header] of headers.entries()) {
    record[header] = row.values[index] ?? '';
  }
  return record;
}

/** Escapes one value for output. Used by the downloadable template. */
export function toCsvValue(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toCsv(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  return [headers, ...rows].map((row) => row.map(toCsvValue).join(',')).join('\r\n');
}
