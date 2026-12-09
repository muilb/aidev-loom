// Env của process con: allowlist (02 §5, 02 §6.3), không phải loại trừ. Spike S6 — ADR-006.

import { AGENT_ENV_BASE, AGENT_ENV_FORCED } from '@aidev/contracts';

/** Allowlist cơ bản (02 §5) — một nguồn duy nhất ở contracts. */
export const BASE_ENV_ALLOWLIST: readonly string[] = AGENT_ENV_BASE;

/**
 * Luôn đặt cho process con (02 §5, ADR-006): `NoDefaultCurrentDirectoryInExePath=1` (01 §6.3), git không tự gc
 * (02 §14.1), `GIT_TERMINAL_PROMPT=0`.
 */
export const FORCED_ENV: Readonly<Record<string, string>> = AGENT_ENV_FORCED;

export interface ChildEnvOptions {
  passEnv?: readonly string[] | undefined;
  setEnv?: Readonly<Record<string, string>> | undefined;
  neverPassEnv?: readonly string[] | undefined;
}

/** Tra biến không phân biệt hoa thường (Windows: `Path` và `PATH` là một). */
export function getEnvCI(env: Readonly<Record<string, string | undefined>>, name: string): string | undefined {
  const exact = env[name];
  if (exact !== undefined) return exact;
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(env)) if (k.toLowerCase() === lower && v !== undefined) return v;
  return undefined;
}

/**
 * Dựng env cho process con từ env của engine. Tên biến so không phân biệt hoa thường; mỗi biến xuất hiện
 * đúng một lần với tên chuẩn của allowlist / `passEnv` (tránh `Path` + `PATH` cùng lúc).
 */
export function buildChildEnv(
  parent: Readonly<Record<string, string | undefined>>,
  opts: ChildEnvOptions = {},
): Record<string, string> {
  const never = new Set((opts.neverPassEnv ?? []).map((n) => n.toLowerCase()));
  const out = new Map<string, [string, string]>();
  const put = (name: string, value: string | undefined): void => {
    if (value === undefined || never.has(name.toLowerCase())) return;
    out.set(name.toLowerCase(), [name, value]);
  };
  for (const name of [...BASE_ENV_ALLOWLIST, ...(opts.passEnv ?? [])]) put(name, getEnvCI(parent, name));
  for (const [k, v] of Object.entries(opts.setEnv ?? {})) put(k, v);
  for (const [k, v] of Object.entries(FORCED_ENV)) out.set(k.toLowerCase(), [k, v]);
  return Object.fromEntries(out.values());
}
