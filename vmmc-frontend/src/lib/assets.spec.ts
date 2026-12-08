import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// What every visit has to download. These read the source and the files, because there is nothing to render here.
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PUBLIC = path.resolve(SRC, '..', 'public')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(full)
    return /\.(ts|tsx|css)$/.test(entry.name) && !/\.spec\./.test(entry.name) ? [full] : []
  })
}
const sources = sourceFiles(SRC).map((file) => ({ file: path.relative(SRC, file), text: readFileSync(file, 'utf8') }))

describe('fonts', () => {
  it('are served by the app, so no page asks Google for them', () => {
    expect(sources.filter((s) => /fonts\.(googleapis|gstatic)\.com/.test(s.text)).map((s) => s.file)).toEqual([])
  })

  it('are the same families and weights as before', () => {
    const layout = readFileSync(path.join(SRC, 'app', 'layout.tsx'), 'utf8')
    const imported = [...layout.matchAll(/^import '@fontsource\/([a-z-]+)\/(\d{3})\.css'/gm)].map((m) => `${m[1]} ${m[2]}`)
    expect(imported).toEqual(['poppins 400', 'poppins 500', 'poppins 600', 'poppins 700', 'public-sans 400', 'public-sans 500', 'public-sans 600'])
  })
})

describe('pictures', () => {
  const used = sources.flatMap((s) => [...s.text.matchAll(/src="\/([^"]+\.(?:png|jpe?g|webp|svg))"/g)].map((m) => m[1]))

  it('every picture the screens ask for exists', () => {
    expect(used.length).toBeGreaterThan(0)
    expect(used.filter((name) => !existsSync(path.join(PUBLIC, name)))).toEqual([])
  })

  it('stays light: no picture is heavier than 60 KB, the tab icon no heavier than 20 KB', () => {
    const heavy = readdirSync(PUBLIC).filter((name) => statSync(path.join(PUBLIC, name)).size > 60 * 1024)
    expect(heavy).toEqual([])
    expect(statSync(path.join(SRC, 'app', 'icon.png')).size).toBeLessThanOrEqual(20 * 1024)
  })
})
