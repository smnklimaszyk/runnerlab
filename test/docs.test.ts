import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { EXIT } from '../src/cli/problems.ts'
import { main } from '../src/cli/main.ts'
import { getToken } from '../src/cli/token.ts'
import { readSettings } from '../src/settings/read.ts'
import { company, NOW } from './truth.ts'
import { aWorld } from './world.ts'

// What the documentation says about the program must be true. The generated parts are checked by `pnpm docs:check`.

const ROOT = path.join(import.meta.dirname, '..')
const all = (folder: string, ending: string) =>
  readdirSync(path.join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .map((name) => path.posix.join(folder, name.replaceAll('\\', '/')))
    .filter((name) => name.endsWith(ending) && !name.includes('superpowers'))
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')

const pages = [...readdirSync(ROOT).filter((name) => name.endsWith('.md')), ...all('docs', '.md')]
/** The code blocks of a page in one language, also those inside a list. */
const blocks = (page: string, language: string) =>
  [...read(page).matchAll(new RegExp(`^( *)\`\`\`${language}\\n([\\s\\S]*?)^\\1\`\`\`$`, 'gm'))].map(
    ([, indent = '', text = '']) => text.replaceAll(new RegExp(`^${indent}`, 'gm'), ''),
  )

test('all pages of version 0.1 are there', () => {
  expect(pages).toEqual(
    expect.arrayContaining([
      'README.md',
      'CHANGELOG.md',
      'CONTRIBUTING.md',
      'SECURITY.md',
      'AGENTS.md',
      'CLAUDE.md',
      'docs/architecture.md',
      'docs/calculation.md',
      'docs/daily-import.md',
      'docs/report.md',
      'docs/settings.md',
      'docs/token-and-privacy.md',
    ]),
  )
})

describe('rules and tests name each other', () => {
  const page = 'docs/calculation.md'
  const sections = new Map(
    read(page)
      .split(/^###? /m)
      .flatMap((section) => {
        const number = /^(\d+(?:\.\d+)?) /.exec(section)?.[1]
        return number === undefined ? [] : [[number, section] as const]
      }),
  )
  const tests = [...all('src', '.test.ts'), ...all('test', '.test.ts')]
  const numbered = tests.flatMap((file) =>
    [...read(file).matchAll(/(?:describe|test|\]\))\(\s*['"`](\d+(?:\.\d+)?): /g)].map(([, number = '']) => ({
      number,
      file,
    })),
  )

  test.each([...sections])('rule %s names a test that has its number', (number, section) => {
    const files = [...(/^Tests: (.+)$/m.exec(section)?.[1] ?? '').matchAll(/\]\(\.\.\/([^)]+)\)/g)].map(
      ([, file]) => file,
    )
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) expect(numbered).toContainEqual({ number, file })
  })

  test('every test with a number belongs to a rule on this page', () => {
    expect(numbered.length).toBeGreaterThan(20)
    for (const { number, file } of numbered) {
      expect(sections.get(number) ?? `rule ${number} is missing`).toContain(`(../${file})`)
    }
  })
})

test('every threshold of the code is on the page about the calculation', () => {
  const names = (file: string, line: RegExp) => [...read(file).matchAll(line)].map(([, name]) => name)
  const thresholds = names('src/core/thresholds.ts', /^export const (\w+)/gm)
  expect(thresholds.length).toBeGreaterThan(15)
  expect(names('docs/calculation.md', /^\| \d[^|]*\| `(\w+)`/gm)).toEqual(thresholds)
})

test('every example of runnerlab.yml can be read', () => {
  const examples = pages.flatMap((page) => blocks(page, 'yaml').map((text) => ({ page, text })))
  expect(examples.length).toBeGreaterThan(2)
  for (const { page, text } of examples) expect(readSettings(text), `${page}\n${text}`).toHaveProperty('settings')
})

test('every command and every option exists', async () => {
  const world = aWorld(company, { now: NOW })
  await main({ ...world, args: ['--help'] })
  const commands = pages.flatMap((page) =>
    ['sh', 'powershell', 'ini'].flatMap((language) =>
      blocks(page, language)
        .flatMap((text) => text.split('\n'))
        .flatMap((line) => /(?:^|[\s/])runnerlab((?: [^\s&|;>]+)+)/.exec(line)?.[1]?.trim().split(' ') ?? [])
        .filter((word) => /^(--|[a-z]+$)/.test(word))
        .map((word) => ({ page, word })),
    ),
  )
  expect(commands.length).toBeGreaterThan(5)
  for (const { page, word } of commands) expect(world.printed.out, page).toContain(` ${word}`)
})

test.each(['linux', 'win32'])(
  'the README has the command for the token that the program shows: %s',
  async (platform) => {
    const place = { env: {}, platform, terminal: null, ghToken: () => Promise.resolve(null) }
    const message = await getToken(place).then(
      () => '',
      (error: unknown) => String(error),
    )
    const command = /It is not shown:\n {3}(.+)\n/.exec(message)?.[1]
    expect(command).toContain('GH_TOKEN')
    expect([...blocks('README.md', 'sh'), ...blocks('README.md', 'powershell')]).toContain(`${command}\n`)
  },
)

test('the exit codes', () => {
  const rows = [...read('docs/report.md').matchAll(/^\| `(\d+)` +\|/gm)].map(([, code]) => Number(code))
  expect(rows).toEqual(Object.values(EXIT))
})

test('every link leads somewhere', () => {
  const anchorOf = (heading: string) =>
    heading
      .toLowerCase()
      .replaceAll(/[^\p{L}\p{N}\s_-]/gu, '')
      .trim()
      .replaceAll(/\s/g, '-')
  const anchors = (page: string) => [...read(page).matchAll(/^#+ (.+)$/gm)].map(([, heading = '']) => anchorOf(heading))
  for (const page of pages) {
    for (const [link, target = ''] of read(page).matchAll(/\]\((?!https?:|mailto:)([^)\s]+)\)/g)) {
      const [file = '', anchor] = target.split('#')
      const wanted = file === '' ? page : path.posix.join(path.posix.dirname(page), file)
      expect(existsSync(path.join(ROOT, wanted)), `${page}: ${link}`).toBe(true)
      if (anchor !== undefined) expect(anchors(wanted), `${page}: ${link}`).toContain(anchor)
    }
  }
})

test('AGENTS.md stays short, and CLAUDE.md is the same text', () => {
  expect(read('AGENTS.md').trimEnd().split('\n').length).toBeLessThanOrEqual(80)
  expect(read('CLAUDE.md')).toBe('@AGENTS.md\n')
})
