// Numbers and days as words. Every text of the program writes them in this way.

/** 12345 is written 12,345. */
export const grouped = (number: number): string => String(number).replaceAll(/\B(?=(\d{3})+(?!\d))/g, ',')

export const counted = (number: number, one: string, many = `${one}s`): string =>
  `${grouped(number)} ${number === 1 ? one : many}`

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/** `2026-12-07` is written 7 December 2026, or 7 December beside another day of the same year. */
export function dayInWords(date: string, beside?: string): string {
  const [year = '', month, day] = date.split('-')
  const words = `${Number(day)} ${MONTHS[Number(month) - 1]}`
  return beside?.startsWith(`${year}-`) ? words : `${words} ${year}`
}

export const listed = (words: readonly string[], last = ' and '): string =>
  words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')}${last}${words.at(-1)}`

/** The first to the last of these days: `1 to 29 December 2026`. */
export function periodInWords(days: readonly string[]): string {
  const [first = '', last = ''] = [days[0], days.at(-1)]
  if (first === last) return dayInWords(first)
  const from = first.slice(0, 7) === last.slice(0, 7) ? String(Number(first.slice(8))) : dayInWords(first, last)
  return `${from} to ${dayInWords(last)}`
}

const PLACES = ['', 'second ', 'third ', 'fourth ', 'fifth ', 'sixth ', 'seventh ', 'eighth ', 'ninth ', 'tenth ']
const ENDINGS = new Map([
  [1, 'st'],
  [2, 'nd'],
  [3, 'rd'],
])

/** 1 is the worst, 2 the second worst. */
export function nthWorst(place: number): string {
  const word = PLACES[place - 1]
  if (word !== undefined) return `${word}worst`
  const isTeen = place % 100 > 10 && place % 100 < 14
  return `${place}${(isTeen ? undefined : ENDINGS.get(place % 10)) ?? 'th'} worst`
}

export const minutesInWords = (minutes: number): string =>
  minutes === 0 ? 'under a minute' : `${grouped(minutes)} min`

/** Waits can be short, so they keep their seconds. */
export function waitInWords(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const rest = minutes > 0 && seconds % 60 === 0 ? [] : [`${seconds % 60} s`]
  return [...(minutes > 0 ? [`${grouped(minutes)} min`] : []), ...rest].join(' ')
}
