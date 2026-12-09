// Env allowlist cho process agent (02 §5): không truyền khoá của vendor khác / của app.
const ALLOW = [
  'PATH', 'Path', 'PATHEXT', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'LANG', 'TEMP', 'TMP',
  'SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles',
  'CLAUDE_CODE_GIT_BASH_PATH', 'CODEX_HOME',
];

export function agentEnv(extra: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ALLOW) {
    const v = process.env[k];
    if (v !== undefined) out[k] = v;
  }
  return { ...out, ...extra };
}
