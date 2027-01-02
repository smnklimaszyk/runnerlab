import { EXIT } from './problems.ts'

/** The oldest version of Node on which the program is tested. package.json names it too. */
const OLDEST = 24

// The program imports this file first, before any other part uses something that an older Node does not have.
const { node } = process.versions
if (Number.parseInt(node, 10) < OLDEST) {
  process.stderr.write(`Runner Lab needs Node ${OLDEST} or newer. This is Node ${node}.\n`)
  process.exit(EXIT.usage)
}
