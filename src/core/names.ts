// What a name is. Names come from GitHub, from runnerlab.yml and from a person at the terminal. All of them go through
// `cleanName` when they enter the program, so that the same name is the same text everywhere.

/** Rule 1.10: without characters that nobody sees, but that can move or colour other text. */
export function cleanName(name: string): string {
  return name.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
}

/** `owner/name` with the characters that GitHub allows. Only such a name may become a part of an address. */
export const isRepositoryName = (name: string): boolean =>
  /^[\w.-]+\/[\w.-]+$/.test(name) && !/(^|\/)\.{1,2}(\/|$)/.test(name)

/** Rule 2.2: the name of a job without everything in round brackets, so that a matrix is one family. */
export function familyOf(name: string): string {
  let family = name
  for (let before = ''; before !== family;) {
    before = family
    family = family.replaceAll(/\([^()]*\)/g, '')
  }
  return family.replaceAll(/\s+/g, ' ').trim() || name
}

/** Rule 2.6: whether an entry of `doneWhen` names a job. Without brackets it stands for the whole family. */
export function isNamed(entry: string, name: string): boolean {
  return entry === name || familyOf(name) === entry
}

/**
 * Rule 2.6: whether GitHub's row of a skipped job can stand for a job with another name. A skipped matrix, and a skipped
 * call of another workflow, are one row under the name that stands in the workflow file: `test (${{ matrix.node }})` for
 * `test (20)`, `ci` for `ci / test`. Strangers can choose both names, so this is no regular expression.
 */
export function standsFor(row: string, name: string): boolean {
  const parts = row.split(/\$\{\{.*?\}\}/s)
  const last = parts.pop() ?? ''
  let end = 0
  for (const [i, part] of parts.entries()) {
    const start = name.indexOf(part, end)
    if (start < 0 || (i === 0 && start > 0)) return false
    end = start + part.length
  }
  if (parts.length === 0) return name.startsWith(`${last} (`) || name.startsWith(`${last} / `)
  const isBehind = (text: string) => name.indexOf(text, end) >= 0
  return (name.endsWith(last) && name.length - last.length >= end) || isBehind(`${last} (`) || isBehind(`${last} / `)
}
