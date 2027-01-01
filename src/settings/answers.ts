import { isDeepStrictEqual } from 'node:util'
import { isMap, isScalar, isSeq, parseDocument, type YAMLMap } from 'yaml'
import { onOneLine } from './first.ts'
import { readSettings } from './read.ts'

/**
 * The text of runnerlab.yml with the jobs that must be green before merging, for repositories in which they are
 * missing. Everything else stays as it was typed. null: this text cannot be changed safely.
 */
export function writeDoneWhen(text: string, answers: ReadonlyMap<string, readonly string[]>): string | null {
  let written: string | null = text
  for (const [name, jobs] of answers) written = written && writeOne(written, name, onOneLine(jobs))
  return written !== null && isOnlyAnswered(text, written, answers) ? written : null
}

function writeOne(text: string, name: string, value: string): string | null {
  const repositories = parseDocument(text).get('repositories')
  const entries = isSeq(repositories) ? repositories.items.filter(isMap) : []
  const entry = entries.find((item) => item.get('name') === name)
  const nameEnd = entry && nodeOf(entry, 'name')?.range?.[1]
  if (!entry || nameEnd === undefined) return null

  const lineEnd = (from: number) => {
    const end = text.slice(from).search(/\r?\n|$/)
    return from + end
  }
  const key = entry.items.find((pair) => isScalar(pair.key) && pair.key.value === 'doneWhen')?.key
  if (isScalar(key) && key.range) {
    // an empty key: a guess behind it goes, any other comment stays
    const end = lineEnd(key.range[1])
    const comment = text.slice(key.range[1] + 1, end).trim()
    const kept = /^#\s*\[/.test(comment) || comment === '' ? '' : ` ${comment}`
    return `${text.slice(0, key.range[1])}: ${value}${kept}${text.slice(end)}`
  }
  if (entry.flow) return `${text.slice(0, nameEnd)}, doneWhen: ${value}${text.slice(nameEnd)}`
  const nameKey = entry.items.find((pair) => isScalar(pair.key) && pair.key.value === 'name')?.key
  const start = isScalar(nameKey) ? (nameKey.range?.[0] ?? 0) : 0
  const indent = ' '.repeat(start - (text.lastIndexOf('\n', start) + 1))
  const newLine = text.includes('\r\n') ? '\r\n' : '\n'
  const end = lineEnd(nameEnd)
  return `${text.slice(0, end)}${newLine}${indent}doneWhen: ${value}${text.slice(end)}`
}

const nodeOf = (map: YAMLMap, key: string) => {
  const node = map.get(key, true)
  return isScalar(node) ? node : undefined
}

function isOnlyAnswered(before: string, after: string, answers: ReadonlyMap<string, readonly string[]>): boolean {
  const old = readSettings(before)
  const now = readSettings(after)
  if (!('settings' in old && 'settings' in now)) return false
  const repositories = old.settings.repositories.map((entry) => ({
    ...entry,
    doneWhen: answers.get(entry.name) ?? entry.doneWhen,
  }))
  return isDeepStrictEqual(now.settings, { ...old.settings, repositories })
}
