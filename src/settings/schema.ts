import * as z from 'zod'
import { cleanName, isRepositoryName } from '../core/names.ts'

// Every key of runnerlab.yml, also those that later versions use, so that a file of today stays valid. Each message says
// what to write instead; read.ts puts the name of the key in front of it. docs/settings.md is generated from this file:
// a key with a description is in its table, a key without one is not used yet.

/** A map with these keys and no others. */
function keys<Shape extends z.core.$ZodLooseShape>(shape: Shape, wrong?: string) {
  const known = Object.keys(shape).join(', ')
  return z.strictObject(shape, {
    error: ({ code }) =>
      code === 'unrecognized_keys'
        ? `Known are: ${known}.`
        : (wrong ?? `must be a map with some of these keys: ${known}.`),
  })
}
/** One entry of a list. People often write only its name. */
const entryOf = <Shape extends z.core.$ZodLooseShape>(example: string, shape: Shape) =>
  keys(shape, `must have a name in every entry, for example ${example}.`)
const list = <Item extends z.ZodType>(item: Item, example: string, also = '') =>
  z.array(item, { error: `must be a list, for example ${example}.${also}` })
/** A list of maps with these keys. Whoever writes only numbers or names gets the example too. */
const listOfMaps = <Shape extends z.core.$ZodLooseShape>(shape: Shape, example: string, also = '') =>
  list(keys(shape, `must be a list, for example ${example}.${also}`), example, also)

const word = (message: string) => z.string({ error: message }).overwrite(cleanName).min(1, message)
const name = word(
  'must be a text. Put a name with a colon, or one that looks like a number, in quotes, for example "Test: unit" or "1.0".',
)
const names = (example: string) => list(name, example)
const whole = (from: number) => {
  const error = `must be a whole number from ${from} on.`
  return z.int({ error }).min(from, error)
}
/** Makes a union use its own message instead of that of one of its parts. */
const ABORT = { abort: true } as const
const above0 = z.number({ error: 'must be a number above 0.' }).positive('must be a number above 0.')
const date = z.iso.date({ error: 'must be a day that exists, written like 2026-06-01.' })

const AMOUNT = 'must be an amount without VAT, for example 120 or 0.005 USD.'
const amount = z.union([z.number().min(0, ABORT), z.string().regex(/^\d+(\.\d+)? USD$/, ABORT)], { error: AMOUNT })
const knownAmount = z.union([amount, z.literal('unknown')], {
  error: 'must be an amount, for example 120, or unknown.',
})
const DURATION = /^\d+(\.\d+)? ?(s|min)$/
const duration = (or: string) =>
  z.union([z.string().regex(DURATION, ABORT), z.literal(or)], { error: `must be a time, for example 45 s, or ${or}.` })

const timeZone = z
  .string({ error: 'must be a name like Europe/Berlin.' })
  .refine(isTimeZone, 'must be a name like Europe/Berlin.')

export function isTimeZone(text: string): boolean {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: text }).resolvedOptions().timeZone !== ''
  } catch {
    return false
  }
}

const TARGET = 'must be a time in whole minutes, for example 30 min.'
const repository = entryOf('- name: owner/name', {
  name: z
    .string({ error: 'must be owner/name.' })
    .refine(isRepositoryName, 'must be owner/name.')
    .describe(
      '`owner/name`, as GitHub calls it today. An older name works if an import has saved the repository under it.',
    ),
  target: z
    .string({ error: TARGET })
    .regex(/^[1-9]\d{0,3} ?min$/, TARGET)
    .transform((text) => Number.parseInt(text, 10) * 60_000)
    .optional(),
  doneWhen: names('[test, lint]')
    .min(1, 'must name at least one job. If none has to be green, leave it out.')
    .optional()
    .describe(
      'The jobs that must be green before merging, by the names that they have today. The time of a pull request ends ' +
        'with the last of them. `test` also stands for `test (1)` and `test (2)`. Without this key the report has no ' +
        'minutes for the repository.',
    ),
})

const labels = names('[self-hosted, linux]').min(1, 'must name at least one label.')
const step = z.enum(['second', 'minute', 'hour'], { error: 'must be second, minute or hour.' })
const machines = {
  threads: whole(1).optional(),
  memoryGb: above0.optional(),
  slotsPerServer: above0.optional(),
  maximum: z
    .union([z.int().min(1, ABORT), z.literal('none')], { error: 'must be a whole number from 1 on, or none.' })
    .optional(),
  minIdle: z
    .union(
      [
        z.int().min(0, ABORT),
        z.strictObject({
          count: z.int().min(0, ABORT),
          days: z.string().regex(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)(-(Mon|Tue|Wed|Thu|Fri|Sat|Sun))?$/, ABORT),
          from: z.iso.time({ precision: -1 }),
          to: z.iso.time({ precision: -1 }),
        }),
      ],
      { error: 'must be a whole number, or for example { count: 5, days: Mon-Fri, from: "08:00", to: "18:00" }.' },
    )
    .optional(),
  startupTime: duration('measured').optional(),
  idleTimeout: duration('none').optional(),
  upkeepPerMonth: knownAmount.optional(),
  price: keys({
    month: amount.optional(),
    setup: amount.optional(),
    monthsKept: whole(1).optional(),
    hour: amount.optional(),
    minute: amount.optional(),
    step: step.optional(),
    spot: z.boolean({ error: 'must be true or false.' }).optional(),
  }).optional(),
}

const KINDS = ['fixed', 'on-demand', 'vendor', 'github'] as const
type Kind = (typeof KINDS)[number]
const kind = z.enum(KINDS, { error: 'must be fixed, on-demand, vendor or github.' })

/** Keys that only pools of these kinds have. */
const ONLY: Record<string, readonly Kind[]> = {
  servers: ['fixed'],
  slots: ['fixed'],
  sharedWithOthers: ['fixed'],
  slotsPerServer: ['fixed', 'on-demand'],
  minIdle: ['on-demand'],
  idleTimeout: ['on-demand'],
  upkeepPerMonth: ['on-demand'],
  maximum: ['on-demand', 'vendor', 'github'],
  startupTime: ['on-demand', 'vendor', 'github'],
  month: ['fixed'],
  setup: ['fixed'],
  monthsKept: ['fixed'],
  hour: ['on-demand'],
  spot: ['on-demand'],
  minute: ['vendor', 'github'],
  step: ['on-demand', 'vendor'],
}
type Context = z.core.$RefinementCtx
const refuse = (context: Context, path: (string | number)[], message: string) => {
  context.addIssue({ code: 'custom', path, message })
}
function checkKind(entry: { kind?: Kind | undefined; price?: object | undefined }, context: Context): void {
  for (const [path, map] of [
    [[], entry],
    [['price'], entry.price ?? {}],
  ] as const) {
    for (const key of Object.keys(map)) {
      if (entry.kind && ONLY[key] && !ONLY[key].includes(entry.kind))
        refuse(context, [...path, key], `does not belong to a pool of the kind ${entry.kind}.`)
    }
  }
}

const LATER = 'For a later version: this one does not use it.'
const pool = entryOf('- name: linux', {
  name: name.describe('What the report calls these runners.'),
  kind: kind.optional(),
  labels: labels
    .optional()
    .describe('All labels of these runners. A job belongs to the pool if every label that it asks for is here.'),
  group: name.optional().describe('Instead of `labels`: the runner group of these runners.'),
  slots: listOfMaps(
    {
      perServer: above0.describe(`How many slots of this size one server has. ${LATER}`),
      labels: labels.describe('All labels of the runners of this size.'),
      memoryGb: above0.optional(),
    },
    '[{ perServer: 5, labels: [linux, big] }, { perServer: 7, labels: [small] }]',
    ' If all slots are equal, leave it out, because labels is enough.',
  )
    .min(1, 'must have a line for every size of slots.')
    .optional()
    .describe('Instead of `labels`, if the servers have slots of several sizes: one line for every size.'),
  servers: listOfMaps(
    {
      from: date
        .optional()
        .describe(
          'The first day with this number of servers. Without it: since before the history began. The report leaves ' +
            'out all days up to the `from` of the first line, because the runners were others then.',
        ),
      count: whole(0).describe(`The number of servers. ${LATER}`),
    },
    '[{ from: 2026-06-01, count: 4 }]',
  )
    .optional()
    .describe('One line for every change of the number of servers, the oldest first.'),
  sharedWithOthers: z.enum(['yes', 'no', 'unknown'], { error: 'must be yes, no or unknown.' }).optional(),
  selfHostedOnly: names('[deploy]')
    .optional()
    .describe(`Jobs that must stay on your own servers. ${LATER} It does not notice a wrong name either.`),
  runnerNames: z
    .record(z.string(), names('["ci-1-*"]'), {
      error: 'must name the runners of every server, for example { ci-1: ["ci-1-*"] }.',
    })
    .optional()
    .describe(
      'The names of the runners on every server; `*` stands for any characters. Needed if a job fits several pools: ' +
        'only the name of its runner then tells in which of them it ran.',
    ),
  ...machines,
}).superRefine((entry, context) => {
  checkKind(entry, context)
  if (entry.slots) {
    if (entry.labels ?? entry.group ?? entry.slotsPerServer)
      refuse(context, ['slots'], 'takes the place of labels, group and slotsPerServer. Keep only one of the two forms.')
  } else if (entry.labels && entry.group)
    refuse(context, ['group'], 'takes the place of labels. Keep only one of them.')
  else if (!entry.labels && !entry.group)
    refuse(context, ['labels'], 'is missing: enter the labels of these runners, or their runner group under group.')

  const seen = new Set<string>()
  for (const [i, slot] of (entry.slots ?? []).entries()) {
    const text = JSON.stringify(cleanLabels(slot.labels))
    if (seen.has(text))
      refuse(context, ['slots', i, 'labels'], 'are the same labels as in a line before. Make one line of them.')
    seen.add(text)
  }
  for (const [i, { from }] of (entry.servers ?? []).entries()) {
    const before = entry.servers?.[i - 1]
    if (before && !(from && from > (before.from ?? '')))
      refuse(context, ['servers', i], 'must be in the order of their days, and only the first one may be without from.')
  }
})

const comparison = entryOf('- name: new server', {
  name,
  kind,
  replaces: list(
    z.union([keys({ label: name, workflows: names('[ci.yml]').optional() }), keys({ pool: name })], {
      error: 'must be { label: ubuntu-latest }, with workflows: [ci.yml] if needed, or { pool: linux }.',
    }),
    '[{ label: ubuntu-latest }]',
  ),
  ...machines,
}).superRefine(checkKind)

export const settingsFile = keys(
  {
    version: z
      .literal(1, {
        error: ({ input }) =>
          typeof input === 'number' && input > 1
            ? 'is from a newer version of Runner Lab. Update Runner Lab to read this file.'
            : 'must be 1. Write version: 1 at the top of the file.',
      })
      .describe('The version of this format.'),
    timeZone: timeZone
      .optional()
      .describe('The time zone of the days and hours in the report, for example `Europe/Berlin`. Without it: UTC.'),
    repositories: list(repository, '- name: owner/name').optional().describe('The repositories of the report.'),
    pools: list(pool, '- name: linux')
      .optional()
      .describe("Your runners, one entry for every kind. GitHub's standard runners need none, its larger ones do."),
    compare: list(comparison, '- name: new server').optional(),
    hosted: keys({
      plan: z
        .enum(['free', 'pro', 'team', 'enterprise'], { error: 'must be free, pro, team or enterprise.' })
        .optional(),
      allowance: amount.optional(),
    }).optional(),
    priority: list(
      z.union([keys({ mergeQueue: z.literal(true) }), keys({ workflow: name })], {
        error: 'must be { mergeQueue: true } or { workflow: release.yml }.',
      }),
      '[{ mergeQueue: true }]',
    ).optional(),
    upkeepPerMonth: knownAmount.optional(),
    migrationCost: knownAmount.optional(),
    currency: keys({
      code: z.string().regex(/^[A-Z]{3}$/, 'must be three capital letters, for example EUR.'),
      perUsd: above0,
      date,
    }).optional(),
  },
  'The file must begin with version: 1.',
).superRefine(({ repositories = [], pools = [] }, context) => {
  const twice = (rows: readonly { name: string }[], key: string, what: string) => {
    const seen = new Set<string>()
    for (const [i, row] of rows.entries()) {
      if (seen.has(row.name.toLowerCase())) refuse(context, [key, i, 'name'], `is here twice. ${what}`)
      seen.add(row.name.toLowerCase())
    }
  }
  twice(repositories, 'repositories', 'Every repository has one entry.')
  twice(pools, 'pools', 'Every pool needs a name of its own.')

  const poolOf = new Map<string, string>()
  for (const [i, entry] of pools.entries()) {
    for (const [server, patterns] of Object.entries(entry.runnerNames ?? {})) {
      for (const [place, pattern] of patterns.entries()) {
        const before = poolOf.get(pattern)
        const message = `has "${pattern}" like a server of pool ${before}. A runner belongs to one server.`
        if (before) refuse(context, ['pools', i, 'runnerNames', server, place], message)
        poolOf.set(pattern, entry.name)
      }
    }
  }
})

export type SettingsFile = z.output<typeof settingsFile>

/** Rule 1.5: lower case and sorted. */
export const cleanLabels = (all: readonly string[]): string[] =>
  [...new Set(all.map((label) => label.toLowerCase()))].toSorted()
