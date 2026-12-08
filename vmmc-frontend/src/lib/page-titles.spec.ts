import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PAGE_TITLES } from './page-titles'

// A browser tab, a bookmark and a screen reader all name a page by its title (WCAG 2.4.2). Every page has its own.
const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'app')

function pageFolders(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return pageFolders(path.join(dir, entry.name))
    return entry.name === 'page.tsx' ? [dir] : []
  })
}
const route = (dir: string) => '/' + path.relative(APP, dir).split(path.sep).filter((part) => !part.startsWith('(')).join('/')
// "/" only sends the visitor on to the dashboard or the sign-in page.
const pages = pageFolders(APP).filter((dir) => route(dir) !== '/')

describe('page titles', () => {
  it('has one title for every page, and none for pages that do not exist', () => {
    expect(Object.keys(PAGE_TITLES).sort()).toEqual(pages.map(route).sort())
  })

  it('never gives two pages the same title', () => {
    const titles = Object.values(PAGE_TITLES)
    expect(new Set(titles).size).toBe(titles.length)
  })

  it('each page actually uses its own title', () => {
    const unused = pages.filter((dir) => {
      const wanted = `title: PAGE_TITLES['${route(dir)}']`
      // A page that runs in the browser cannot export metadata, so its folder's layout does.
      return !['page.tsx', 'layout.tsx'].some((name) => existsSync(path.join(dir, name)) && readFileSync(path.join(dir, name), 'utf8').includes(wanted))
    })
    expect(unused.map(route)).toEqual([])
  })

  it('puts the system name after each title', () => {
    expect(readFileSync(path.join(APP, 'layout.tsx'), 'utf8')).toContain("template: '%s | VMMC Surveillance'")
  })
})
