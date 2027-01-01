import { PassThrough } from 'node:stream'
import { stripVTControlCharacters } from 'node:util'
import { describe, expect, test } from 'vitest'
import { createAsk } from './ask.ts'

function aTerminal() {
  const input = new PassThrough()
  const output = Object.assign(new PassThrough(), { isTTY: true, columns: 80 })
  let shown = ''
  output.on('data', (data: Buffer) => (shown += data.toString()))
  const controller = new AbortController()
  let stops = 0
  const ask = createAsk(input, output, controller.signal, () => {
    stops++
    controller.abort(new Error('stopped'))
  })
  return { ask, input, shown: () => stripVTControlCharacters(shown), stops: () => stops }
}

describe('a question in the terminal', () => {
  test('what somebody types appears once, in every question', async () => {
    const { ask, input, shown, stops } = aTerminal()
    for (const name of ['First', 'Second', 'Third']) {
      const answer = ask(`${name}? `)
      input.write('yes\r')
      expect(await answer).toBe('yes')
    }
    expect(shown()).toBe('First? yes\r\nSecond? yes\r\nThird? yes\r\n')
    expect(stops()).toBe(0)
  })

  test.each([
    ['Ctrl+C', (input: PassThrough) => input.write('\u0003')],
    ['Ctrl+D', (input: PassThrough) => input.write('\u0004')],
    ['the end of the input', (input: PassThrough) => input.end()],
  ])('%s stops the program once', async (_, act) => {
    const { ask, input, stops } = aTerminal()
    const answer = ask('First? ')
    act(input)
    await expect(answer).rejects.toThrow()
    expect(stops()).toBe(1)
  })
})
