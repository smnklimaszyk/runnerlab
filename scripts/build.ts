import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { build } from 'esbuild'
import * as z from 'zod'
import { readRelease } from '../src/cli/release.ts'

// Makes the one file of the package, and the licences of the packages that are in it. The same source always gives the
// same bytes, so that anybody can compare a release with its tag.

const ROOT = path.join(import.meta.dirname, '..')
const PROGRAM = 'dist/runnerlab.js'
const LICENSES = 'THIRD-PARTY-LICENSES.txt'
const About = z.object({ name: z.string(), version: z.string(), license: z.string() })

const { metafile } = await build({
  absWorkingDir: ROOT, // the file names paths, and these do not depend on where the project is
  entryPoints: ['src/cli/runnerlab.ts'],
  outfile: PROGRAM,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  charset: 'utf8',
  define: { RUNNERLAB_RELEASE: JSON.stringify(readRelease(ROOT)) },
  // yaml is a CommonJS package and requires modules of Node
  banner: { js: "import { createRequire } from 'node:module'\nconst require = createRequire(import.meta.url)" },
  metafile: true,
  logLevel: 'warning',
})
chmodSync(path.join(ROOT, PROGRAM), 0o755)

const folders = Object.keys(metafile.inputs).flatMap((file) => /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+/.exec(file) ?? [])
const packages = [...new Set(folders)].map((folder) => {
  const read = (name: string) => readFileSync(path.join(ROOT, folder, name), 'utf8')
  const { name, version, license } = About.parse(JSON.parse(read('package.json')))
  return `${name} ${version}, ${license}\n\n${read('LICENSE').trim()}\n`
})
writeFileSync(
  path.join(ROOT, LICENSES),
  `${PROGRAM} contains these packages:\n\n${packages.toSorted().join(`\n${'-'.repeat(80)}\n\n`)}`,
)
