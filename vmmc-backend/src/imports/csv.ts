/** One record of a CSV file: the cells, and the line of the file the record starts on (what a person sees in Excel or Notepad). */
export interface CsvRecord {
  line: number;
  cells: string[];
}

export interface CsvParseResult {
  records: CsvRecord[];
  /** Set when the file cannot be read at all (a quoted value that never closes); `records` is empty then. */
  error: string | null;
}

/**
 * Reads CSV text the way Excel writes it (RFC 4180): commas between values, a value in double quotes when it holds a comma, a
 * quote or a line break, a quote inside quotes written twice, lines ending in CRLF, LF or CR, and an optional byte-order mark
 * at the very start. A blank line comes back as a record with one empty cell, so the caller decides to skip it.
 *
 * Deliberately lenient about one thing: a quote in the middle of an unquoted value is kept as it is (Excel never writes
 * one, but a hand-edited file might), because refusing the whole file for it would not help the person fix their data.
 */
export function parseCsv(input: string): CsvParseResult {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = '';
  let inQuotes = false;
  let quoteOpenedOnLine = 1;
  let line = 1;
  let recordLine = 1;

  const endCell = () => {
    cells.push(cell);
    cell = '';
  };
  const endRecord = () => {
    endCell();
    records.push({ line: recordLine, cells });
    cells = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell === '') {
      inQuotes = true;
      quoteOpenedOnLine = line;
    } else if (ch === ',') {
      endCell();
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRecord();
      line++;
      recordLine = line;
    } else {
      cell += ch;
    }
  }

  if (inQuotes) {
    return {
      records: [],
      error: `A value in quotes that opens on line ${quoteOpenedOnLine} never closes. Check for a stray quote mark (") around that line.`,
    };
  }
  // The last record has no line break after it; a file that ends with one adds no empty record.
  if (cell !== '' || cells.length > 0) endRecord();
  return { records, error: null };
}
