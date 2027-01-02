// The import table of docs/architecture.md stands in oxlint.config.ts. This test proves that lint really applies it:
// it checks small wrong files in a copy of the folders.
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'

const root = path.resolve(import.meta.dirname, '..')

const forbiddenImports = [
  ['core/workload', '../evidence/days.ts'],
  ['core/evidence', '../answer/words.ts'],
  ['core/answer', '../evidence/facts.ts'],
  ['core/view', '../thresholds.ts'],
  ['core/evidence', '../../github/client.ts'],
  ['core/evidence', 'node:fs'],
  ['core/evidence', 'zod'],
  ['github', '../core/workload/pushes.ts'],
  ['github', '../archive/files.ts'],
  ['archive', '../github/client.ts'],
  ['settings', '../core/thresholds.ts'],
  ['archive', '../core/names.ts'],
  ['archive', './../core/names.ts'],
  // a new folder, before it has a row in the table
  ['core/replay', '../contract.ts'],
  ['core/replay', '../../github/client.ts'],
  ['core/replay', 'node:fs'],
  ['web', '../core/contract.ts'],
  // the ways to the network, and to other programs
  ['cli', 'node:https'],
  ['github', 'node:http2'],
  ['archive', 'net'],
  ['settings', 'undici'],
  ['web', 'node:tls'],
  ['cli', 'node:child_process'],
] as const
const allowedImports = [
  ['core/workload', '../contract.ts'],
  ['core/workload', '../names.ts'],
  ['settings', '../core/names.ts'],
  ['core/evidence', '../workload/pushes.ts'],
  ['core/view', '../answer/facts.ts'],
  ['github', '../core/thresholds.ts'],
  ['github', 'node:crypto'],
  ['cli', '../core/evidence/days.ts'],
  ['cli', '../settings/read.ts'],
  ['cli', 'node:readline/promises'],
  ['settings', 'yaml'],
  ['core/replay', './own.ts'],
  ['web', './own.ts'],
  ['web', 'node:fs'],
] as const
const forbiddenInCore = [
  'new Date()',
  'Date.now()',
  'new Intl.DateTimeFormat()',
  'Math.random()',
  'Math.log(2)',
  'Math.pow(2, 0.5)',
  'Math.atan2(1, 2)',
  'globalThis.Date.now()',
  'process.env',
  'fetch("x")',
  '"a".localeCompare("b")',
  '(1).toLocaleString()',
]

let folder: string
let output: string
const importing = (target: string) => `import { x } from '${target}'\n\nexport const y = x\n`

/** The problems that lint found in one of the sample files. */
const problems = (file: string) => output.split('\n').filter((line) => line.startsWith(`src/${file}:`))

beforeAll(() => {
  mkdirSync(path.join(root, '.tmp'), { recursive: true })
  folder = mkdtempSync(path.join(root, '.tmp', 'boundaries-'))
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(folder, file)), { recursive: true })
    writeFileSync(path.join(folder, file), text)
  }
  cpSync(path.join(root, 'oxlint.config.ts'), path.join(folder, 'oxlint.config.ts'))
  write('tsconfig.json', '{ "include": ["src"] }')
  for (const [i, [place, target]] of forbiddenImports.entries()) write(`src/${place}/wrong${i}.ts`, importing(target))
  for (const [i, [place, target]] of allowedImports.entries()) write(`src/${place}/right${i}.ts`, importing(target))
  for (const [i, text] of forbiddenInCore.entries()) write(`src/core/evidence/use${i}.ts`, `export const x = ${text}\n`)
  write('src/core/contract.ts', importing('./thresholds.ts'))
  write('src/core/names.ts', importing('zod'))
  write('src/cli/runnerlab.ts', "import { spawn } from 'node:child_process'\n\nexport const x = [fetch, spawn]\n")
  for (const place of ['cli', 'github', 'web']) write(`src/${place}/network.ts`, 'export const x = fetch("x")\n')
  write('src/core/evidence/exact.ts', 'export const x = Math.max(Math.floor(2.5), Math.ceil(1.5))\n')
  write('src/core/evidence/a.test.ts', importing('vitest'))
  const oxlint = path.join(root, 'node_modules', 'oxlint', 'bin', 'oxlint')
  output = spawnSync(process.execPath, [oxlint, '--no-ignore', '--format', 'unix', path.join(folder, 'src')], {
    cwd: folder,
    encoding: 'utf8',
  }).stdout.replaceAll('\\', '/')
})
afterAll(() => {
  rmSync(folder, { recursive: true, force: true })
})

test.each(forbiddenImports.map(([place, target], i) => ({ place, target, i })))(
  '$place must not import $target',
  ({ place, i }) => {
    expect(problems(`${place}/wrong${i}.ts`).join('\n')).toContain('no-restricted-imports')
  },
)

test.each(['core/contract.ts', 'core/names.ts'])('%s imports nothing', (file) => {
  expect(problems(file).join('\n')).toContain('no-restricted-imports')
})

test.each(allowedImports.map(([place, target], i) => ({ place, target, i })))(
  '$place may import $target',
  ({ place, i }) => {
    expect(problems(`${place}/right${i}.ts`).join('\n')).not.toContain('no-restricted-imports')
  },
)

test('tests in core may import vitest', () => {
  expect(problems('core/evidence/a.test.ts').join('\n')).not.toContain('no-restricted-imports')
})

test.each(['cli', 'github', 'web'])('%s must not use the fetch of Node', (place) => {
  expect(problems(`${place}/network.ts`).join('\n')).toContain('no-restricted-globals')
})

test('only cli/runnerlab.ts has the real fetch, and starts another program', () => {
  expect(problems('cli/runnerlab.ts')).toEqual([])
})

test.each(forbiddenInCore.map((text, i) => ({ text, i })))('core must not use $text', ({ i }) => {
  expect(problems(`core/evidence/use${i}.ts`).join('\n')).toMatch(/no-restricted-(globals|properties)/)
})

test('core may use exact functions of Math', () => {
  expect(problems('core/evidence/exact.ts')).toEqual([])
})
