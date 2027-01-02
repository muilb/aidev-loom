// Bộ kiểm lệnh shell của agent (T-06-52, 02 §7.3, AC-06-17): lexer Bash / PowerShell của `adapters/isolation` với biến môi
// trường mà shell của agent thấy. Lõi quyết định deny; vắng bộ kiểm này thì mọi lệnh Bash / PowerShell bị chặn.
import os from 'node:os';
import { createShellInspector, type ShellInspector } from '@aidev/adapter-isolation';
import { pickAgentEnv } from '@aidev/contracts';

/** Danh sách nhiều đường dẫn / đuôi file, không phải một đường dẫn: để là biến lạ (`echo $PATH` vẫn in được). */
const LISTS = new Set(['PATH', 'PATHEXT']);

/** `/c/Users/dev/`, `C:\Users\dev` → cùng một khoá. */
const dirKey = (p: string): string => p.replace(/\\/g, '/').replace(/^\/([a-z])(?=\/|$)/i, '$1:').replace(/\/+$/, '').toLowerCase();

/**
 * Biến được mở trong đường dẫn của lệnh: đúng allowlist env của process agent (`pickAgentEnv`), không có biến xác thực; biến khác
 * → lệnh không phân tích được (bị chặn). `HOME`: Git Bash và PowerShell tự đặt khi env không có. Env có `HOME` trỏ chỗ khác thư
 * mục home của Windows thì hai shell hiểu `$HOME` khác nhau → coi là biến lạ.
 */
export function shellVars(env: Readonly<Record<string, string | undefined>>, home: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(pickAgentEnv(env, []))) {
    const key = k.toUpperCase();
    if (v !== '' && !LISTS.has(key)) vars[key] = v;
  }
  if (vars['HOME'] === undefined || dirKey(vars['HOME']) === dirKey(home)) vars['HOME'] = home;
  else delete vars['HOME'];
  return vars;
}

export function engineShellInspector(platform: NodeJS.Platform): ShellInspector {
  return createShellInspector({ vars: shellVars(process.env, os.homedir()), platform });
}
