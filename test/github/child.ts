// One import against the invented GitHub in a process of its own, so that test/kill.test.ts can kill it.
import { setTimeout as pause } from 'node:timers/promises'
import { runImport } from '../../src/cli/import.ts'
import { inventCompany } from './company.ts'
import { createGitHub } from './server.ts'

const [archive = '', folder = ''] = process.argv.slice(2)
const NOW = Date.parse('2026-12-30T14:00:00Z')
const clock = { now: NOW }
const company = inventCompany(3, { until: NOW, days: 50, pushesPerDay: 3 })
const github = createGitHub(company, { now: () => clock.now, limit: 1_000_000 })

process.stdout.write('begins\n')
process.exitCode = await runImport(
  {
    release: { version: '0.1.0', date: '2026-12-31' },
    args: [],
    env: { RUNNERLAB_ARCHIVE: archive, GH_TOKEN: 'invented' },
    platform: process.platform,
    home: folder,
    folder,
    timeZone: 'Europe/Berlin',
    now: () => clock.now,
    sleep: (time, signal) => pause(time, undefined, { signal }),
    // every answer takes 4 s of the invented clock, so that something is written after every 15 runs
    fetch: async (input, init) => {
      clock.now += 4000
      return github.fetch(input, init)
    },
    out: () => {},
    err: () => {},
    terminal: null,
    ghToken: () => Promise.resolve(null),
    signal: new AbortController().signal,
  },
  ['acme/shop', 'acme/api'],
  {},
)
