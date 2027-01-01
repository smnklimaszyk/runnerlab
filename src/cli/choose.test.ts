import { expect, test } from 'vitest'
import type { Client } from '../github/client.ts'
import { chooseRepositories } from './choose.ts'

const row = (id: number, name: string, pushed: string | null) => ({
  id,
  full_name: `acme/${name}`,
  private: true,
  archived: false,
  pushed_at: pushed,
  default_branch: 'main',
})
const rows = [
  row(1, 'empty', null),
  row(2, 'old-tool', '2025-03-01T08:00:00Z'),
  row(3, 'shop', '2026-12-29T08:00:00Z'),
  row(4, 'api', '2026-12-30T08:00:00Z'),
]
const client: Client = {
  get: (_, query) => Promise.resolve(query?.['page'] === 1 ? rows : []),
  limit: () => null,
  now: () => 0,
  perRequest: () => 0,
}

test('the repository with the newest push is the first, an empty one the last', async () => {
  let printed = ''
  const ask = (question: string) => {
    expect(question).toBe('Which ones do you want to import? Numbers or names, Enter for all: ')
    return Promise.resolve('4, Shop acme/API')
  }
  const world = { terminal: { columns: () => 80, ask }, err: (text: string) => void (printed += text) }
  expect(await chooseRepositories(world, client, ['acme'])).toEqual(['acme/empty', 'acme/shop', 'acme/api'])
  expect(printed).toBe(
    [
      'Repositories of acme:',
      '1  acme/api       last push 30 December 2026',
      '2  acme/shop      last push 29 December 2026',
      '3  acme/old-tool  last push 1 March 2025',
      '4  acme/empty     empty',
      'Not in this list: archived ones, and those that the token may not see.',
      'If you have runners of your own, a report needs all repositories that use them.',
      '',
    ].join('\n'),
  )
})

test('an answer that is not in the list: it asks again, and says what else works', async () => {
  const answers = ['web', 'other/web 9', '1, /', '9', '1']
  let printed = ''
  const ask = () => Promise.resolve(answers.shift() ?? '')
  const world = { terminal: { columns: () => 80, ask }, err: (text: string) => void (printed += text) }
  expect(await chooseRepositories(world, client, ['acme'])).toEqual(['acme/api'])
  expect(printed.split('\n').slice(7)).toEqual([
    'acme/web is not in this list. To import it all the same: runnerlab import acme/web',
    'other/web is not in this list. To import it all the same: runnerlab import other/web',
    '"/" is not the name of a repository.',
    'There is no number 9.',
    '',
  ])
})
