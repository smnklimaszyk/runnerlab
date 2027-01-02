import type { Block } from '../contract.ts'

// Sentences and tables as text for a terminal. Names were cleaned when they entered the program. Here line breaks and marks
// for the direction are taken out of every text once more.

/** Text is not wider than this, also in a wide terminal. */
const TEXT = 80
const GAP = '  '
const BAR = 40
const NARROWEST_NAME = 8
/** No number is wider than this. A name in another column than the first one can be. */
const WIDEST_NUMBER = 16

export function toTerminal(blocks: readonly Block[], columns: number): string {
  const parts = blocks.map((block) => linesOf(block, columns))
  return `${parts.map((lines) => lines.map((line) => line.trimEnd()).join('\n')).join('\n\n')}\n`
}

function linesOf(block: Block, columns: number): string[] {
  const wide = Math.min(columns, TEXT)
  if (block.kind === 'title' || block.kind === 'text') return wrap(block.text, wide)
  if (block.kind === 'table') return table([block.head, ...block.rows], columns)
  if (block.kind === 'checks') {
    return [
      ...wrap(block.heading, wide),
      ...block.rows.flatMap(({ passed, text }) =>
        wrap(text, wide - 6).map((line, i) => `${i > 0 ? '      ' : passed ? '  ok  ' : '  no  '}${line}`),
      ),
    ]
  }
  const rows = table(
    block.rows.map(({ label, number }) => ['', label, number]),
    wide,
  )
  const bar = Math.min(BAR, wide - widthOf(rows[0] ?? '') - GAP.length)
  return [
    ...wrap(block.heading, wide),
    ...rows.map((row, i) =>
      `${row}${GAP}${'='.repeat(Math.round((block.rows[i]?.part ?? 0) * bar))}`.slice(GAP.length),
    ),
  ]
}

/** The first column is a name and gets what the numbers leave. */
function table(rows: readonly (readonly string[])[], columns: number): string[] {
  const [head = [], ...cells] = rows.map((row) => row.map(clean))
  const widest = (some: readonly string[][], column: number) =>
    Math.max(0, ...some.map((row) => widthOf(row[column] ?? '')))
  const names = widest([head, ...cells], 0)
  const others = head.slice(1).map((_, i) => ({ cells: widest(cells, i + 1), all: widest([head, ...cells], i + 1) }))
  const isTooWide = names + sum(others.map(({ all }) => GAP.length + all)) > columns
  const widths = fitting(
    others.map((column) => ({
      least: Math.min(column.cells, WIDEST_NUMBER),
      all: isTooWide ? Math.min(column.all, WIDEST_NUMBER) : column.all,
    })),
    columns - NARROWEST_NAME,
  )
  const name = Math.min(names, Math.max(NARROWEST_NAME, columns - sum(widths) - GAP.length * widths.length))
  return [head, ...cells].map(([first = '', ...rest]) => {
    const short = shorten(first, name)
    const right = rest.map((cell, i) => {
      const width = widths[i] ?? 0
      const fitted = shorten(cell, width)
      return GAP + ' '.repeat(width - widthOf(fitted)) + fitted
    })
    return inOrder(short + ' '.repeat(name - widthOf(short)) + right.join(''))
  })
}

/** The widths of the columns with numbers. Their heads can be names too, so the longest are shortened if they must. */
function fitting(columns: readonly { least: number; all: number }[], room: number): number[] {
  const widths = columns.map(({ all }) => all)
  while (sum(widths) + GAP.length * widths.length > room) {
    const spare = widths.map((width, i) => (width > (columns[i]?.least ?? 0) ? width : 0))
    const longest = spare.indexOf(Math.max(...spare))
    if ((spare[longest] ?? 0) <= 1) break
    widths[longest] = (widths[longest] ?? 0) - 1
  }
  return widths
}

const sum = (numbers: readonly number[]) => numbers.reduce((total, number) => total + number, 0)

/** Takes characters out of the middle, because names often differ at their end. */
function shorten(name: string, width: number): string {
  if (widthOf(name) <= width) return name
  const letters = lettersOf(name)
  let [from, to] = [0, letters.length]
  for (let room = width - 1; from < to;) {
    const isLeft = from <= letters.length - to
    room -= widthOf(letters[isLeft ? from : to - 1] ?? '')
    if (room < 0) break
    if (isLeft) from++
    else to--
  }
  return `${letters.slice(0, from).join('')}…${letters.slice(to).join('')}`
}

/** Lines that are shorter than `width`, but with at least one letter: a terminal can say that it has no columns. */
export function wrap(text: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  let room = width - 1
  const next = () => {
    lines.push(line)
    line = ''
    room = width - 1
  }
  for (const word of clean(text).split(' ')) {
    const needed = widthOf(word)
    if (line !== '' && 1 + needed > room) next()
    if (line !== '') {
      line += ' '
      room--
    }
    // a word that is longer than a line
    for (const part of needed > room ? lettersOf(word) : [word]) {
      const columns = widthOf(part)
      if (line !== '' && columns > room) next()
      line += part
      room -= columns
    }
  }
  return [...lines, line].map(inOrder)
}

/** Every letter with the accents that follow it. */
const lettersOf = (text: string): string[] => text.match(/.\p{M}*/gsu) ?? []

/** Without control characters, marks for the direction of the text, line breaks, and more than one blank. */
const clean = (text: string) =>
  text
    .replaceAll(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, (found) => (/^[\n\t\r]+$/.test(found) ? ' ' : ''))
    .replaceAll(/\p{Cf}/gu, '')
    .replaceAll(/[\s\u115F\u1160\u2800\u3164\uFFA0]+/g, ' ')
    .trim()

/** Letters that are read from right to left, for example Hebrew and Arabic, and what is between them within a name. */
const RIGHT_TO_LEFT = (() => {
  const letter = '[\\u0590-\\u08FF\\uFB1D-\\uFDFF\\uFE70-\\uFEFF\\u{10800}-\\u{10FFF}\\u{1E800}-\\u{1EFFF}]'
  return new RegExp(`${letter}(?:(?:(?! {2})[^\\p{L}\\p{N}])*${letter})*`, 'gu')
})()
/** Without the marks before and after such letters many programs show the numbers behind them in reverse order. */
const inOrder = (line: string) => line.replaceAll(RIGHT_TO_LEFT, '\u200E$&\u200E')

const WIDE =
  /[\u1100-\u115F\u2E80-\u303E\u3041-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFD}]|\p{Emoji_Presentation}/u

/** How many columns of a terminal a text takes. */
function widthOf(text: string): number {
  let width = 0
  for (const letter of text) width += /\p{M}/u.test(letter) ? 0 : WIDE.test(letter) ? 2 : 1
  return width
}
