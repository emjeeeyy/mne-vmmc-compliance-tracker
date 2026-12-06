import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// The client has not confirmed that "TB DOTS Unit", "TB DOTS Office" or "TB Head" exist as an office or a title
// (PAPER_REQUIREMENTS.md section 8, "Who is the admin"). Say "TB DOTS" for the program and
// "an administrator" for the person who acts. The screens cannot be rendered in a unit test here, so this reads their source
// instead. If the client names the office, change this pattern in the same commit.
const UNCONFIRMED = /\bTB DOTS (Unit|Office)\b|\bTB (Data )?Head\b/i
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(full)
    return /\.(ts|tsx)$/.test(entry.name) && !/\.spec\./.test(entry.name) ? [full] : []
  })
}

describe('no screen or helper names an office or title the client has not confirmed', () => {
  it('finds none in any non-test source file', () => {
    const found = sourceFiles(SRC).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .map((text, index) => ({ file: path.relative(SRC, file), line: index + 1, text: text.trim() }))
        .filter((hit) => UNCONFIRMED.test(hit.text)),
    )
    expect(found).toEqual([])
  })
})
