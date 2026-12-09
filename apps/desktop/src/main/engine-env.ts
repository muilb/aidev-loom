// Env của engine và mọi process con của nó: không tìm exe trong thư mục hiện tại (01 §6.3, spike S6).
export function engineEnv(base: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined) env[k] = v;
  env['NoDefaultCurrentDirectoryInExePath'] = '1';
  return env;
}
