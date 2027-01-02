import { checkToken } from '../github/client.ts'
import { EXIT, Problem } from './problems.ts'
import type { World } from './world.ts'

const VARIABLES = ['GH_TOKEN', 'GITHUB_TOKEN']
/** Also for the PowerShell that every Windows has, which does not know `-MaskInput`. */
const POWERSHELL = "$env:GH_TOKEN = [Net.NetworkCredential]::new('', (Read-Host -AsSecureString)).Password"
/** GitHub fills in its form from this address. */
const FORM = 'https://github.com/settings/personal-access-tokens/new?name=Runner+Lab&actions=read&metadata=read'

export interface Access {
  token: string
  renew?: () => Promise<string | null>
}

/** Only an import needs a token. It is never an argument, never stored and never printed. */
export async function getToken(world: Pick<World, 'env' | 'platform' | 'terminal' | 'ghToken'>): Promise<Access> {
  for (const name of VARIABLES) {
    const token = world.env[name]
    if (token) return { token: checked(token, `The text in ${name}`) }
  }
  const answer = await world.terminal?.ask(
    `There is no token in ${VARIABLES.join(' or ')}.\n` +
      "Use the login of GitHub's command line tool (gh) this time? It can also write to\n" +
      'your repositories, but Runner Lab only reads. [y/N] ',
  )
  if (!/^y(es)?$/i.test(answer?.trim() ?? '')) throw new Problem(explain(world.platform), EXIT.usage)
  const token = await world.ghToken()
  if (token === null) {
    throw new Problem(
      `gh is not installed, or nobody is logged in. Run gh auth login, or:\n${explain(world.platform)}`,
      EXIT.usage,
    )
  }
  return { token: checked(token, 'The login of gh'), renew: () => world.ghToken() }
}

function checked(token: string, what: string): string {
  const reason = checkToken(token)
  if (reason) throw new Problem(`${what} cannot be a token. ${reason}`, EXIT.usage)
  return token
}

function explain(platform: string): string {
  const enter = platform === 'win32' ? POWERSHELL : 'read -rs GH_TOKEN && export GH_TOKEN'
  return `Runner Lab needs a token that can read your Actions:
1. Create one. This address fills in the permissions (Actions: read and
   Metadata: read). As the owner choose the owner of the repositories: your
   organisation, or yourself if they are your own. Then choose the
   repositories that you want to import.
   ${FORM}
2. Start this command, paste the token and press Enter. It is not shown:
   ${enter}
3. Start the same command again.`
}
