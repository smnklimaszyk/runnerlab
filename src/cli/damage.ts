import path from 'node:path'
import { type Place, putAside, readReads, type Reads } from '../archive/archive.ts'
import type { Stretch } from '../core/contract.ts'
import { isInside, join } from '../core/workload/gaps.ts'
import { textOf } from '../github/lists.ts'
import type { Progress } from './progress.ts'
import { type Read, timesOf } from './stretches.ts'

// A file of the archive that is not as it was written cannot be used, so an import reads its runs again. Until this is
// done nobody may delete the file, because it alone shows that runs of its month are missing. Then it is put aside.

export interface Damage {
  /** Says which files of a repository are damaged. */
  found(place: Place, files: readonly string[]): void
  /** At the end of an import: puts the files aside whose runs were read again, and says that the others are needed. */
  end(): void
}

/** The month in UTC to which a file of the archive belongs. */
const monthOf = (file: string): string => path.basename(path.dirname(file))

const timeOfMonth = (file: string): Stretch => {
  const [year = 0, month = 0] = monthOf(file).split('-').map(Number)
  return { from: Date.UTC(year, month - 1), to: Date.UTC(year, month) }
}

/** What imports have read. A line does not count if a file of its month is damaged: it may have had the runs. */
export function usableReads(stored: Reads): Read[] {
  const damaged = new Set(stored.damaged.map(monthOf))
  return timesOf(stored.reads.filter(({ from }) => !damaged.has(from.slice(0, 7))))
}

/**
 * The times of which an import does not say that GitHub has deleted runs, although some are missing: what was before the
 * first import, what other imports have read, and the months of damaged files, which may have had these runs.
 */
export function knownTimes({ reads, damaged }: Reads): Stretch[] {
  const times = timesOf(reads)
  // for the first import that is always
  const first = times.reduce((least, { at }) => Math.min(least, at), Infinity)
  return [{ from: 0, to: first }, ...times, ...damaged.map(timeOfMonth)]
}

/** `time` is what this import reads, and `all` the time of which GitHub can have runs now. */
export function createDamage(root: string, time: Stretch, all: Stretch, progress: Progress): Damage {
  const found: { place: Place; files: readonly string[] }[] = []
  /** Whether everything was read that GitHub can still have of the month of a file. */
  const isRead = (file: string, read: readonly Stretch[]) => {
    const month = timeOfMonth(file)
    const there = { from: Math.max(all.from, month.from), to: Math.min(all.to, month.to) }
    return there.from >= there.to || isInside(there, read)
  }
  return {
    found(place, files) {
      found.push({ place, files })
      for (const file of files) {
        const next = isRead(file, [time]) ? '\nIts runs are read again now, as far as GitHub still has them.' : ''
        progress.note(`Damaged:\n  ${file}${next}`)
      }
    },
    end() {
      let needed = 0
      for (const { place, files } of found) {
        if (files.length === 0) continue
        const { reads, damaged } = readReads(root, place)
        const read = join(timesOf(reads.filter(({ at }) => at === textOf(all.to))))
        for (const file of files) {
          // the same runs make the same file with the same name, and then it is whole again
          const isWhole = !damaged.includes(file)
          if (!isWhole && !isRead(file, read)) {
            needed++
            continue
          }
          if (!isWhole) putAside(file)
          const name = isWhole ? '' : ` It is now called ${path.basename(file)}.damaged and is not used any more.`
          progress.note(`The runs of the damaged file are read again, as far as GitHub still has them.${name}`)
        }
      }
      if (needed === 0) return
      const [what, whose] = needed === 1 ? ['file', 'its'] : ['files', 'their']
      progress.note(`Do not delete the damaged ${what} before an import has read ${whose} runs again.`)
    },
  }
}
