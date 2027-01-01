import { defineConfig, type OxlintOverride } from 'oxlint'

// What every folder may import from the others (docs/architecture.md). A new folder may import nothing until it is here.
const MAY_IMPORT: Record<string, string[]> = {
  'core/workload': ['../contract.ts', '../thresholds.ts', '../names.ts'],
  'core/evidence': ['../contract.ts', '../thresholds.ts', '../names.ts', '../workload'],
  'core/answer': ['../contract.ts', '../thresholds.ts'],
  'core/view': ['../contract.ts', '../answer'],
  github: ['../core/contract.ts', '../core/thresholds.ts', '../core/names.ts'],
  archive: ['../core/contract.ts'],
  settings: ['../core/contract.ts', '../core/names.ts'],
  cli: ['../*'],
}
const NETWORK = {
  regex: '^((node:)?(http|https|http2|net|tls|dgram)|undici|ws)$',
  message: 'Only src/github/client.ts uses the network, with the fetch that it is given.',
}
const OTHER_PROGRAMS = { regex: '^(node:)?child_process$', message: 'Only src/cli/runnerlab.ts starts one: gh.' }
const PACKAGES = { regex: '^[^.]', message: 'core/ uses neither packages nor Node.' }

function imports(files: string, allowed: string[], ...forbidden: { regex: string; message: string }[]): OxlintOverride {
  const table = {
    group: ['../**', '**/../**', ...allowed.flatMap((target) => [`!${target}`, `!${target}/**`])],
    message: 'Not allowed by the table in docs/architecture.md.',
  }
  return { files: [files], rules: { 'no-restricted-imports': ['error', { patterns: [table, ...forbidden] }] } }
}

const exactMath = 'Only exact functions of Math, so that every machine gets the same numbers.'
const sameInput = 'The same input must always give the same report.'

export default defineConfig({
  plugins: ['typescript', 'unicorn', 'oxc', 'import', 'node', 'promise'],
  categories: { correctness: 'error', suspicious: 'error', perf: 'error' },
  options: { typeAware: true },
  rules: {
    // requests and files are handled one after another on purpose
    'no-await-in-loop': 'off',
    // a small function reads best where it is used, and copies are safer than changed rows
    'unicorn/consistent-function-scoping': 'off',
    'oxc/no-map-spread': 'off',
    'typescript/no-misused-promises': 'error',
    'typescript/switch-exhaustiveness-check': 'error',
    'typescript/no-explicit-any': 'error',
    'typescript/consistent-type-imports': 'error',
  },
  overrides: [
    // for every file the last one that fits counts
    imports('src/**', [], NETWORK, OTHER_PROGRAMS),
    imports('src/core/**', [], PACKAGES),
    ...Object.entries(MAY_IMPORT).map(([folder, allowed]) =>
      folder.startsWith('core/')
        ? imports(`src/${folder}/**`, allowed, PACKAGES)
        : imports(`src/${folder}/**`, allowed, NETWORK, OTHER_PROGRAMS),
    ),
    imports('src/core/*.ts', [], { regex: '.', message: 'What all of core/ uses imports nothing itself.' }),
    imports('src/cli/runnerlab.ts', MAY_IMPORT['cli'] ?? [], NETWORK),
    {
      files: ['src/**'],
      rules: {
        'no-restricted-globals': [
          'error',
          ...['fetch', 'WebSocket', 'EventSource'].map((name) => ({ name, message: NETWORK.message })),
        ],
      },
    },
    // the real fetch, its type, and its only user
    {
      files: ['src/cli/runnerlab.ts', 'src/cli/world.ts', 'src/github/client.ts'],
      rules: { 'no-restricted-globals': 'off' },
    },
    {
      files: ['src/core/**'],
      rules: {
        'no-restricted-globals': [
          'error',
          ...['Date', 'Intl', 'process', 'fetch', 'console', 'setTimeout', 'setInterval', 'performance', 'crypto'].map(
            (name) => ({ name, message: sameInput }),
          ),
          { name: 'globalThis', message: sameInput },
        ],
        'no-restricted-properties': [
          'error',
          {
            object: 'Math',
            allowProperties: ['abs', 'ceil', 'floor', 'max', 'min', 'round', 'sign', 'trunc'],
            message: exactMath,
          },
          ...['localeCompare', 'toLocaleString', 'toLocaleLowerCase', 'toLocaleUpperCase'].map((property) => ({
            property,
            message: 'Depends on the language of the machine.',
          })),
        ],
      },
    },
    {
      files: ['src/**/*.test.ts'],
      rules: { 'no-restricted-imports': 'off', 'no-restricted-globals': 'off', 'no-restricted-properties': 'off' },
    },
    { files: ['src/**/*.test.ts', 'test/**'], rules: { 'typescript/no-unsafe-type-assertion': 'off' } },
  ],
})
