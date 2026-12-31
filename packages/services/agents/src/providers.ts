// `providers.status` (F12 R5, R8; F16 R7) và `isolation.status` (F12 R10). Không tốn token: chỉ `authStatus()` và
// `listModels()` (có cache). Không bao giờ trả giá trị khoá (AC-12-06): chuỗi tự do của provider qua `redactSecrets`
// và bỏ mọi giá trị của biến env khai trong `manifest.auth.envKeys`.
import { ApiFailure, apiError, BUILTIN_SENSITIVE_PATTERNS, DEFAULT_POLICY, REDACTED, redactSecrets, type ApiOutput, type AuthStatus, type ProviderStatus, type TreeKillMethod } from '@aidev/contracts';
import { providerTurns, type KernelServices, type ProviderRegistry } from '@aidev/kernel';
import { createSettingsStore, providerMaxConcurrent } from '@aidev/service-settings';

/**
 * `KernelServices.providers` do engine-host dựng (PR nối dây của luồng A). Tới khi trường đó có trong `services.ts`,
 * đọc qua kiểu mở rộng này; vắng = engine chưa nối registry.
 */
export type AgentServices = KernelServices & { providers?: ProviderRegistry };

/** Registry của engine; vắng → `unsupported` reason `not_configured` (engine chưa nối provider). */
export function requireProviders(services: AgentServices): ProviderRegistry {
  if (!services.providers) throw new ApiFailure(apiError('unsupported', 'Engine chưa nối provider registry', { reason: 'not_configured' }));
  return services.providers;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const RATE_SQL = `SELECT ts, payload_json AS payloadJson FROM events
  WHERE type = 'agent_rate_limited' AND ts >= ? AND json_extract(payload_json, '$.provider') = ? ORDER BY id`;

/** Che secret trong chuỗi provider trả về: mẫu chung + giá trị thật của các biến env khoá. */
export function scrub(text: string, envKeys: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env): string {
  let out = redactSecrets(text);
  for (const k of envKeys) {
    const v = env[k];
    if (v && v.length >= 4) out = out.split(v).join(REDACTED);
  }
  return out;
}

async function safeAuth(registry: ProviderRegistry, id: string, envKeys: readonly string[]): Promise<AuthStatus> {
  const p = registry.get(id);
  try {
    const a = p ? await p.authStatus() : { state: 'unknown' as const };
    return {
      state: a.state,
      ...(a.method ? { method: a.method } : {}),
      ...(a.detail ? { detail: scrub(a.detail, envKeys).slice(0, 2000) } : {}),
    };
  } catch (err) {
    return { state: 'unknown', detail: scrub(err instanceof Error ? err.message : String(err), envKeys).slice(0, 2000) };
  }
}

/** Lượt agent đang chạy của provider = `agent_turns` chưa kết thúc; lượt đang chờ đọc từ hàng lượt của engine (02 §5). */
function runningTurns(services: Pick<KernelServices, 'db'>, provider: string): number {
  return services.db.prepare('SELECT COUNT(*) AS n FROM agent_turns WHERE provider = ? AND ended_at IS NULL').get<{ n: number }>(provider)?.n ?? 0;
}

function rateLimits(services: Pick<KernelServices, 'db' | 'now'>, provider: string): { count: number; until: number | null } {
  const now = services.now();
  const rows = services.db.prepare(RATE_SQL).all<{ ts: number; payloadJson: string }>(now - DAY_MS, provider);
  let until: number | null = null;
  for (const r of rows) {
    try {
      const retryAt = (JSON.parse(r.payloadJson) as { retryAt?: unknown }).retryAt;
      if (typeof retryAt === 'number' && retryAt > now && (until === null || retryAt > until)) until = retryAt;
    } catch {
      // payload hỏng → bỏ qua mốc chờ
    }
  }
  return { count: rows.length, until };
}

type ModelFields = Pick<ProviderStatus, 'models' | 'modelsError' | 'modelsReadAt' | 'modelsPending'>;

/** Provider có bản nhớ → trả ngay, không chờ (F12 R6); không có → đọc qua `listModels()`. */
async function modelFields(registry: ProviderRegistry, id: string, envKeys: readonly string[]): Promise<ModelFields> {
  const view = registry.modelList(id);
  if (view) return { models: view.models.slice(0, 500), modelsError: view.error === null ? null : scrub(view.error, envKeys).slice(0, 2000), modelsReadAt: view.readAt, ...(view.pending ? { modelsPending: true } : {}) };
  try {
    return { models: (await (registry.get(id)?.listModels() ?? Promise.resolve([]))).slice(0, 500), modelsError: null };
  } catch (err) {
    return { models: [], modelsError: scrub(err instanceof Error ? err.message : String(err), envKeys).slice(0, 2000) };
  }
}

export async function providersStatus(services: AgentServices): Promise<ApiOutput<'providers.status'>> {
  const registry = services.providers;
  if (!registry) return { items: [] };
  const settings = createSettingsStore(services).get();
  const items: ProviderStatus[] = [];
  for (const manifest of registry.manifests().slice(0, 50)) {
    const envKeys = manifest.auth.envKeys;
    const rl = rateLimits(services, manifest.id);
    items.push({
      manifest,
      sdkVersion: null,
      auth: await safeAuth(registry, manifest.id, envKeys),
      ...(await modelFields(registry, manifest.id, envKeys)),
      turns: { running: runningTurns(services, manifest.id), waiting: providerTurns(services, manifest.id).waiting, maxConcurrent: providerMaxConcurrent(settings, manifest.id) },
      rateLimitedUntil: rl.until,
      rateLimited24h: rl.count,
    });
  }
  return { items };
}

/**
 * v1 chỉ có Mức A (F12 R10, README §9); danh sách nhạy cảm built-in chỉ xem (F12 R15). `treeKill`: cách engine đang dừng cây tiến
 * trình (ADR-006, T-08-21), vắng khi engine-host không biết.
 */
export function isolationStatus(treeKill?: TreeKillMethod): ApiOutput<'isolation.status'> {
  return {
    level: 'A', supported: ['A'], sensitive: [...BUILTIN_SENSITIVE_PATTERNS], protectedPaths: [...DEFAULT_POLICY.protected_paths],
    ...(treeKill ? { treeKill } : {}),
  };
}
