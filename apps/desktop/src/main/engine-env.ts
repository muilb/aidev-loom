// Env của engine và mọi process con của nó: không tìm exe trong thư mục hiện tại (01 §6.3, spike S6).
// Khoá audit đi qua kênh điều khiển, không bao giờ qua env: bỏ `AIDEV_AUDIT_KEY_HEX` (ADR-007 Quyết định 8).
export const ENGINE_ENV_DROP = ['AIDEV_AUDIT_KEY_HEX'] as const;

export function engineEnv(base: NodeJS.ProcessEnv): Record<string, string> {
  const drop = new Set<string>(ENGINE_ENV_DROP.map((k) => k.toUpperCase()));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined && !drop.has(k.toUpperCase())) env[k] = v;
  env['NoDefaultCurrentDirectoryInExePath'] = '1';
  return env;
}
