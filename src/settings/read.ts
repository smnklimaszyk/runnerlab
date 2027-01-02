import { type Document, isMap, isNode, isSeq, LineCounter, parseDocument, visit, type YAMLParseError } from 'yaml'
import type * as z from 'zod'
import type { PoolSettings, Settings } from '../core/contract.ts'
import { cleanLabels, type SettingsFile, settingsFile } from './schema.ts'

const EXAMPLES = 'https://github.com/smnklimaszyk/runnerlab/blob/HEAD/docs/settings.md'

export interface Problem {
  line: number
  message: string
}

interface Mistake {
  place: number
  message: string
}

/** The text of runnerlab.yml, or everything that is wrong with it. */
export function readSettings(text: string): { settings: Settings } | { problems: Problem[] } {
  // the older PowerShell of Windows writes UTF-16, where every second character of a file like this is a zero
  if (text.includes('\0')) return { problems: [{ line: 1, message: 'The file must be saved as UTF-8.' }] }
  const lines = new LineCounter()
  const document = parseDocument(text, { lineCounter: lines, prettyErrors: false })
  // the others often follow from the first one
  const [error] = document.errors
  if (error) {
    // the parser can point at the end of the line before
    const start = error.pos[0] + text.slice(error.pos[0]).search(/\S|$/)
    return { problems: [{ line: lines.linePos(start).line, message: explainForm(error, document, start) }] }
  }
  const content = contentOf(document)
  if ('message' in content) {
    return { problems: [{ line: lines.linePos(content.place).line, message: content.message }] }
  }
  const result = settingsFile.safeParse(withoutEmpty(content.value))
  if (result.success) return { settings: toSettings(result.data) }
  const problems = result.error.issues.flatMap((issue) => explain(issue, document, lines))
  const once = new Map(problems.map((problem) => [`${problem.line} ${problem.message}`, problem]))
  return { problems: [...once.values()].toSorted((a, b) => a.line - b.line) }
}

function contentOf(document: Document.Parsed): { value: unknown } | Mistake {
  let mistake: Mistake | undefined
  visit(document, {
    Alias: (_, alias) => {
      // to YAML *name is a copy of what has the mark &name, and here it is the pattern of a name without its quotes
      if (alias.resolve(document) !== undefined) return undefined
      const message = `A text that begins with * needs quotes: "*${alias.source}".`
      mistake = { place: alias.range?.[0] ?? 0, message }
      return visit.BREAK
    },
  })
  if (mistake) return mistake
  try {
    return { value: document.toJS() }
  } catch (error) {
    // far too many copies
    return { place: 0, message: error instanceof Error ? error.message : String(error) }
  }
}

/** What is wrong with the YAML at this place, for somebody who does not know the words of its parser. */
function explainForm(
  { code, message }: Pick<YAMLParseError, 'code' | 'message'>,
  document: Document.Parsed,
  place: number,
): string {
  if (code === 'TAB_AS_INDENT') return 'There is a tab at the beginning of this line. YAML only allows spaces there.'
  if (code === 'DUPLICATE_KEY') return explainTwice(document, place)
  return (
    `This is not correct YAML: ${message}. Look at the spaces at the beginning of the lines, here, above and below, ` +
    'and whether all brackets and quotes are closed. A name with a colon or a # needs quotes. Examples: ' +
    EXAMPLES
  )
}

/** The key at this place is in the same map before. */
function explainTwice(document: Document.Parsed, place: number): string {
  let message = 'The same key is here twice.'
  visit(document, {
    Pair: (_, { key }, path) => {
      if (!isNode(key) || key.range?.[0] !== place) return undefined
      const [list, map] = path.slice(-2)
      // an entry without its hyphen belongs to the one before, and begins with the same key
      const isEntry = isSeq(list) && isMap(map) && String(map.items[0]?.key) === String(key)
      const next = isEntry
        ? `Every new entry begins with a hyphen: - ${String(key)}.`
        : 'Write everything below the first one.'
      message = `"${String(key)}" is here twice. ${next}`
      return visit.BREAK
    },
  })
  return message
}

/** An empty key counts as missing. */
function withoutEmpty(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutEmpty)
  if (value === null || typeof value !== 'object') return value
  const filled = Object.entries(value).filter(([, inner]) => inner !== null)
  return Object.fromEntries(filled.map(([key, inner]) => [key, withoutEmpty(inner)]))
}

function explain(issue: z.core.$ZodIssue, document: Document.Parsed, lines: LineCounter): Problem[] {
  const lineOf = (path: readonly PropertyKey[]) => lines.linePos(placeOf(document, path)).line
  if (issue.code === 'unrecognized_keys') {
    return issue.keys.map((key) => ({
      line: lineOf([...issue.path, key]),
      message: `"${key}" is not known here. ${issue.message}`,
    }))
  }
  const key = issue.path.findLast((part) => typeof part === 'string')
  return [{ line: lineOf(issue.path), message: key === undefined ? issue.message : `"${key}" ${issue.message}` }]
}

/** Where in the text the last part of the path begins, or if it is missing, the last one that is there. */
function placeOf(document: Document.Parsed, path: readonly PropertyKey[]): number {
  let node: unknown = document.contents
  let place = 0
  for (const part of path) {
    let next: unknown
    if (isMap(node)) {
      const pair = node.items.find(({ key }) => String(key) === part)
      if (isNode(pair?.key)) place = pair.key.range?.[0] ?? place
      next = pair?.value
    } else if (isSeq(node) && typeof part === 'number') {
      next = node.items[part]
      if (isNode(next)) place = next.range?.[0] ?? place
    }
    node = next
  }
  return place
}

const toSettings = (file: SettingsFile): Settings => ({
  timeZone: file.timeZone ?? 'UTC',
  repositories: (file.repositories ?? []).map(({ name, target, doneWhen }) => ({
    name,
    target: target ?? null,
    doneWhen: doneWhen ?? null,
  })),
  pools: (file.pools ?? []).map((pool): PoolSettings => ({
    name: pool.name,
    kind: pool.kind ?? null,
    sizes: pool.slots
      ? pool.slots.map(({ labels, perServer }) => ({ labels: cleanLabels(labels), perServer }))
      : pool.labels
        ? [{ labels: cleanLabels(pool.labels), perServer: pool.slotsPerServer ?? null }]
        : [],
    group: pool.group?.toLowerCase() ?? null,
    servers: (pool.servers ?? []).map(({ from, count }) => ({ from: from ?? null, count })),
    runnerNames: new Map(Object.entries(pool.runnerNames ?? {})),
  })),
})
