import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

// The client has not confirmed that "TB DOTS Unit", "TB DOTS Office" or "TB Head" exist as an office or a title
// (PAPER_REQUIREMENTS.md section 8, "Who is the admin"). Say "TB DOTS" for the program and
// "an administrator" for the person who acts. If the client names the office, change this pattern in the same commit.
const UNCONFIRMED = /\bTB DOTS (Unit|Office)\b|\bTB (Data )?Head\b/i;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });
}

describe('no text in the backend names an office or title the client has not confirmed', () => {
  it('finds none in any non-test source file (messages, emails, texts, error answers)', () => {
    const found = sourceFiles(__dirname).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .map((line, index) => ({ file: file.slice(__dirname.length + 1), line: index + 1, text: line.trim() }))
        .filter((hit) => UNCONFIRMED.test(hit.text)),
    );

    expect(found).toEqual([]);
  });
});
