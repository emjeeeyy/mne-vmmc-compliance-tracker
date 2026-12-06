import { parseCsv } from './csv';

const cells = (text: string) => parseCsv(text).records.map((r) => r.cells);

describe('parseCsv', () => {
  it('reads plain rows with commas between values', () => {
    expect(cells('a,b,c\n1,2,3\n')).toEqual([['a', 'b', 'c'], ['1', '2', '3']]);
  });

  it('reads the line endings Excel, Notepad and old Macs write: CRLF, LF and CR', () => {
    expect(cells('a,b\r\n1,2\r\n')).toEqual([['a', 'b'], ['1', '2']]);
    expect(cells('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(cells('a,b\r1,2\r')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('adds no empty record for a file that ends with a line break, and keeps a blank line in the middle as an empty record', () => {
    expect(cells('a\n')).toEqual([['a']]);
    expect(cells('a\n\nb\n')).toEqual([['a'], [''], ['b']]);
  });

  it('keeps empty values, including a trailing one', () => {
    expect(cells('a,,c,\n')).toEqual([['a', '', 'c', '']]);
  });

  it('reads a value in quotes that holds a comma, a doubled quote and a line break', () => {
    expect(cells('"Smith, John","He said ""hi""","line1\nline2"\n')).toEqual([['Smith, John', 'He said "hi"', 'line1\nline2']]);
  });

  it('drops the byte-order mark Excel puts at the start of a UTF-8 file, so the first column keeps its name', () => {
    expect(cells('﻿employee_id,dose\nX,1')[0][0]).toBe('employee_id');
  });

  it('reports the line each record STARTS on, even after a value that spans lines', () => {
    const { records } = parseCsv('a,b\n"x\ny",2\nc,d\n');
    expect(records.map((r) => r.line)).toEqual([1, 2, 4]);
  });

  it('counts a CRLF as one line break, not two', () => {
    expect(parseCsv('a\r\nb\r\nc').records.map((r) => r.line)).toEqual([1, 2, 3]);
  });

  it('refuses a file whose quote never closes, and says which line it opened on', () => {
    const result = parseCsv('a,b\n1,"never closed\n2,3\n');
    expect(result.records).toEqual([]);
    expect(result.error).toContain('line 2');
  });

  it('keeps a quote in the middle of an unquoted value instead of failing the whole file', () => {
    expect(cells('5" nail,2')).toEqual([['5" nail', '2']]);
  });

  it('an empty file has no records and no error', () => {
    expect(parseCsv('')).toEqual({ records: [], error: null });
  });
});
