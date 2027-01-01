import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { EXIT } from '../src/cli/problems.ts'
import { readRelease } from '../src/cli/release.ts'

// Packs the program, installs the package into an empty folder and uses it there: `node test/package.ts`. CI does this
// on Linux, macOS and Windows, with the oldest and the newest Node that the program supports.

const ROOT = path.join(import.meta.dirname, '..')
const WINDOWS = process.platform === 'win32'
const SOURCE = [process.execPath, path.join(ROOT, 'src/cli/runnerlab.ts')]
/** GitHub is an invented one, in the installed program too. */
const PRELOAD = pathToFileURL(path.join(import.meta.dirname, 'github/preload.ts')).href

const temporary = mkdtempSync(path.join(tmpdir(), 'runnerlab-package-'))
const inside = (name: string) => {
  const folder = path.join(temporary, name)
  mkdirSync(folder, { recursive: true })
  return folder
}

interface Options {
  cwd: string
  env?: NodeJS.ProcessEnv
  exit?: number
}

/** Runs a program and returns what it printed. */
function run([command = '', ...args]: string[], { cwd, env = {}, exit = 0 }: Options): { out: string; err: string } {
  // on Windows npm and the installed program are command files, which only a shell can start
  const shell = WINDOWS && command !== process.execPath
  const child = spawnSync(command, args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', shell })
  const printed = `${command} ${args.join(' ')}\n${child.stdout}\n${child.stderr}`
  assert.equal(child.error, undefined, printed)
  assert.equal(child.status, exit, printed)
  return { out: child.stdout, err: child.stderr }
}

const step = (text: string) => process.stdout.write(`${text}\n`)

try {
  step('Packing builds the program, and two packages from the same files have the same bytes')
  rmSync(path.join(ROOT, 'dist'), { recursive: true, force: true })
  const names = [inside('first'), inside('second')].map((folder) => {
    run(['npm', 'pack', '--pack-destination', folder], { cwd: ROOT })
    return readdirSync(folder).map((name) => path.join(folder, name))
  })
  const [first = '', second = ''] = names.flat()
  assert.equal(names.flat().length, 2)
  assert.ok(readFileSync(first).equals(readFileSync(second)))

  step('The package installs without network and without scripts, and brings nothing else')
  const home = inside('home')
  run(['npm', 'install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', first], { cwd: home })
  const modules = path.join(home, 'node_modules')
  const installed = path.join(modules, 'runnerlab')
  assert.deepEqual(readdirSync(modules).toSorted(), ['.bin', '.package-lock.json', 'runnerlab'])
  assert.deepEqual(
    readdirSync(installed, { recursive: true, encoding: 'utf8' })
      .map((name) => name.replaceAll('\\', '/'))
      .toSorted(),
    ['CHANGELOG.md', 'LICENSE', 'README.md', 'THIRD-PARTY-LICENSES.txt', 'dist', 'dist/runnerlab.js', 'package.json'],
  )
  const { dependencies, scripts } = JSON.parse(readFileSync(path.join(installed, 'package.json'), 'utf8')) as {
    dependencies?: object
    scripts: Record<string, string>
  }
  assert.equal(dependencies, undefined)
  for (const name of ['preinstall', 'install', 'postinstall', 'prepare']) assert.equal(scripts[name], undefined, name)
  const licenses = readFileSync(path.join(installed, 'THIRD-PARTY-LICENSES.txt'), 'utf8')
  assert.match(licenses, /^yaml \S+, ISC$/m)
  assert.match(licenses, /^zod \S+, MIT$/m)

  step('It says which version it is, and what is wrong with a command')
  const program = [path.join(modules, '.bin', WINDOWS ? 'runnerlab.cmd' : 'runnerlab')]
  assert.match(
    run([...program, '--version'], { cwd: home }).out,
    new RegExp(`^runnerlab ${readRelease(ROOT).version} `),
  )
  assert.match(run([...program, 'report'], { cwd: home, exit: EXIT.usage }).err, /runnerlab import owner\/name/)

  step('It imports, goes on after a fault, and prints the same report as the source')
  const work = inside('work')
  const env = { RUNNERLAB_ARCHIVE: path.join(temporary, 'archive'), GH_TOKEN: 'invented-token-1' }
  const bundle = [process.execPath, '--import', PRELOAD, path.join(installed, 'dist/runnerlab.js')]
  run([...bundle, 'import', 'acme/shop'], { cwd: work, env: { ...env, TEST_FAULT: 'forbidden' }, exit: EXIT.failed })
  assert.match(run([...bundle, 'import', 'acme/shop'], { cwd: work, env }).out, /^Wrote runnerlab\.yml/m)
  assert.match(run([...program, 'report'], { cwd: work, env }).out, /^acme\/shop +\d+ min +\d+ min +\d+$/m)
  for (const args of [['report'], ['report', '--all'], ['report', '--json'], ['--help'], ['--version']]) {
    assert.deepEqual(run([...program, ...args], { cwd: work, env }), run([...SOURCE, ...args], { cwd: work, env }))
  }
  step(`The package works with Node ${process.versions.node} on ${process.platform}`)
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
