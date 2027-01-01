import { once } from 'node:events'
import { createInterface } from 'node:readline/promises'

/** Asks a person in the terminal. Ctrl+C, Ctrl+D and a closed input all stop the program. */
export function createAsk(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
  signal: AbortSignal,
  stop: () => void,
): (question: string) => Promise<string> {
  return async (question) => {
    const lines = createInterface({ input, output })
    lines.on('SIGINT', stop)
    // Ctrl+D: nobody will answer any more. Only this listener is taken away later, because Node needs its own ones.
    const over = new AbortController()
    const closed = once(lines, 'close', { signal: over.signal }).then(() => {
      stop()
      throw new Error('stopped')
    })
    closed.catch(() => {})
    try {
      return await Promise.race([lines.question(question, { signal }), closed])
    } finally {
      over.abort()
      lines.close()
    }
  }
}
