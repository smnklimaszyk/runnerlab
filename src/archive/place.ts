import path from 'node:path'

/** The folder of the archive: `RUNNERLAB_ARCHIVE`, or the data folder of the operating system. */
export function archiveFolder(
  env: Readonly<Record<string, string | undefined>>,
  platform: string,
  home: string,
): string {
  const paths = platform === 'win32' ? path.win32 : path.posix
  if (env['RUNNERLAB_ARCHIVE']) return paths.resolve(env['RUNNERLAB_ARCHIVE'])
  if (platform === 'win32') return paths.join(env['LOCALAPPDATA'] || paths.join(home, 'AppData', 'Local'), 'runnerlab')
  if (platform === 'darwin') return paths.join(home, 'Library', 'Application Support', 'runnerlab')
  // https://specifications.freedesktop.org/basedir-spec: a relative path must be ignored
  const data = env['XDG_DATA_HOME']
  return paths.join(data && paths.isAbsolute(data) ? data : paths.join(home, '.local', 'share'), 'runnerlab')
}
