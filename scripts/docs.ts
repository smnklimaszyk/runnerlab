import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { format, resolveConfig } from 'prettier'
import * as z from 'zod'
import { release } from '../src/cli/release.ts'
import { factsInWords } from '../src/core/answer/facts.ts'
import { toTerminal } from '../src/core/view/terminal.ts'
import { settingsFile } from '../src/settings/schema.ts'
import { sampleResult } from '../test/sample.ts'

// Writes the parts of the documentation that come from the code. With --check it only says which pages are out of date.
// Such a part stands between two comments: <!-- generated: settings --> and <!-- /generated -->.

const ROOT = path.join(import.meta.dirname, '..')
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')

type Schema = z.core.JSONSchema.BaseSchema
interface Key {
  path: string
  required: boolean
  schema: Schema
}

/** What a list contains. null: it is no list. */
const itemsOf = ({ items }: Schema): Schema | null =>
  typeof items === 'object' && !Array.isArray(items) ? items : null

/** The keys of a map, and below each key those of the maps in it. */
function keysOf(schema: Schema, before = ''): Key[] {
  const map = itemsOf(schema) ?? schema
  return Object.entries(map.properties ?? {}).flatMap(([name, inner]) => {
    if (typeof inner === 'boolean') return []
    const key = { path: `${before}${name}`, required: map.required?.includes(name) ?? false, schema: inner }
    return inner.description === undefined ? [key] : [key, ...keysOf(inner, `${key.path}.`)]
  })
}

function valueOf(schema: Schema): string {
  if (schema.const !== undefined) return `\`${String(schema.const)}\``
  if (schema.type === 'array') return itemsOf(schema)?.type === 'string' ? 'list of texts' : 'list'
  if (schema.type === 'object') return 'map'
  if (schema.type === 'integer') return 'whole number'
  if (schema.format === 'date') return 'day, like `2026-06-01`'
  return schema.type === 'number' ? 'number' : 'text'
}

const keys = keysOf(z.toJSONSchema(settingsFile, { io: 'input', unrepresentable: 'any' }))
const table = (head: string[], rows: string[][]) =>
  [head, head.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n')

const PARTS: Record<string, () => string> = {
  report: () => {
    const text = toTerminal(factsInWords(sampleResult(release()), { all: false }), 80)
    return `\`\`\`text\n${text}\`\`\``
  },
  settings: () =>
    table(
      ['Key', 'Value', 'Meaning'],
      keys.flatMap(({ path: name, required, schema }) =>
        schema.description === undefined
          ? []
          : [[`\`${name}\`${required ? ' (needed)' : ''}`, valueOf(schema), schema.description]],
      ),
    ),
  'settings for later': () =>
    keys
      .filter(({ schema }) => schema.description === undefined)
      .map(({ path: name }) => `\`${name}\``)
      .join(', '),
  result: () => {
    const text = read('src/core/contract.ts')
    const types = text.slice(text.indexOf('/** Why there is no number. */'), text.indexOf('// The answer:'))
    return `\`\`\`ts\n${types.replace(/\/\/ -+\s*$/, '').trim()}\n\`\`\``
  },
  thresholds: () => {
    const all = read('src/core/thresholds.ts').matchAll(/\/\*\* (.+?): (.+) \*\/\nexport const (\w+) = ([\d_.]+)/g)
    return table(
      ['Rule', 'Threshold', 'Value', 'Meaning'],
      [...all].map(([, rule = '', meaning = '', name, value = '']) => [
        rule,
        `\`${name}\``,
        Number(value.replaceAll('_', '')).toLocaleString('en-US'),
        meaning,
      ]),
    )
  },
}

const pages = ['README.md', ...readdirSync(path.join(ROOT, 'docs')).map((name) => `docs/${name}`)]
const used = new Set<string>()
const old: string[] = []
for (const page of pages.filter((name) => name.endsWith('.md'))) {
  const before = read(page)
  const filled = before.replaceAll(
    /(<!-- generated: ([\w ]+) -->\n)[\s\S]*?(\n<!-- \/generated -->)/g,
    (_, begin: string, name: string, end: string) => {
      const part = PARTS[name]
      if (!part) throw new Error(`${page}: nothing is generated under the name "${name}".`)
      used.add(name)
      return `${begin}\n${part()}\n${end}`
    },
  )
  const after = await format(filled, { ...(await resolveConfig(path.join(ROOT, page))), parser: 'markdown' })
  if (after === before) continue
  old.push(page)
  if (!process.argv.includes('--check')) writeFileSync(path.join(ROOT, page), after)
}
const unused = Object.keys(PARTS).filter((name) => !used.has(name))
if (unused.length > 0) throw new Error(`No page shows: ${unused.join(', ')}.`)
if (process.argv.includes('--check') && old.length > 0) {
  throw new Error(`Out of date: ${old.join(', ')}. Run pnpm docs:write.`)
}
