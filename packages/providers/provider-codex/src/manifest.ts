// Manifest, model và ánh xạ tool profile của Codex (01 §3.3, 02 §7.1). v1: chỉ đọc (sandbox read-only).
import type { Effort, ModelInfo, ProviderManifest, ProviderToolProfile } from '@aidev/contracts';

/** Biến xác thực của Codex CLI (02 §5). `CODEX_HOME` quyết định nơi đọc auth.json VÀ nơi ghi phiên (S9). */
export const CODEX_AUTH_ENV: readonly string[] = ['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_HOME'];

export const CODEX_MANIFEST: ProviderManifest = {
  id: 'codex',
  displayName: 'provider.codex',
  // 01 §3.3: codex không làm implementer ở v1 (không có lớp tương đương hook PreToolUse).
  roles: ['reviewer', 'planner', 'assistant'],
  capabilities: { write: false, readScope: 'none', resume: true, slashCommands: false, maxTurns: false, isolationLevels: ['A'] },
  auth: {
    methods: ['cli-login', 'env-key'],
    envKeys: ['OPENAI_API_KEY', 'CODEX_API_KEY'],
    loginHintKey: 'provider.codex.loginHint',
    loginCommand: 'codex login',
  },
};

/** Option sandbox cố định cho mọi profile Codex hỗ trợ — cả ở thread lẫn config (2 lớp, PoC D-68). */
export const CODEX_SANDBOX = {
  sandboxMode: 'read-only',
  approvalPolicy: 'never',
  networkAccessEnabled: false,
  webSearchMode: 'disabled',
} as const;

/**
 * `workspace-write` không ánh xạ được (không chặn được từng tool) → không hỗ trợ (02 §7.1).
 * `none` = `read-only` với cwd là thư mục trống riêng (provider tạo, xoá sau lượt).
 */
export function codexSupportsProfile(profile: ProviderToolProfile): boolean {
  return profile !== 'workspace-write';
}

/** Một mục của `codex debug models` (catalog thô, không tốn token). */
export interface CodexCatalogModel {
  slug: string;
  visibility?: string;
  supported_in_api?: boolean;
  /** Thứ tự Codex xếp model: nhỏ nhất = model Codex tự chọn khi không chỉ định. */
  priority?: number;
  context_window?: number;
  supported_reasoning_levels?: { effort?: string }[];
  /** Loại đầu vào model nhận, ví dụ `["text", "image"]`. */
  input_modalities?: string[];
  description?: string;
}

/** 'gpt-6.2-sol' → 'gpt-sol': cùng dòng model khác phiên bản coi là một family (diversity `model`). */
export function codexFamily(slug: string): string {
  const parts = slug.split('-').filter((p) => !/^\d+(\.\d+)*$/.test(p));
  return parts.join('-') || slug;
}

function costTier(slug: string): ModelInfo['costTier'] {
  // Catalog không có giá: suy theo tên dòng (luna = rẻ, astra = mạnh nhất) — chỉ để hiển thị / cảnh báo budget.
  if (/luna|mini|nano/.test(slug)) return 'low';
  if (/astra|pro/.test(slug)) return 'high';
  return 'mid';
}

export function toModelInfo(m: CodexCatalogModel): ModelInfo | undefined {
  if (m.visibility === 'hide' || m.supported_in_api === false || !m.slug) return undefined;
  const effort = (m.supported_reasoning_levels ?? [])
    .map((l) => l.effort)
    .filter((e): e is Effort => e === 'low' || e === 'medium' || e === 'high');
  return {
    id: m.slug,
    family: codexFamily(m.slug),
    capabilities: { structuredOutput: true, effort, ...(m.context_window ? { contextTokens: m.context_window } : {}),
      // Catalog không ghi → để trống = chưa biết, vẫn cho gửi (F18 R11).
      ...(m.input_modalities ? { image: m.input_modalities.includes('image') } : {}),
    },
    costTier: costTier(m.slug),
  };
}

/**
 * Catalog → `ModelInfo[]` (bỏ model ẩn). Model đứng đầu theo `priority` có alias `default`, để `codex/default` của chuỗi mặc định
 * (01 §3.3 "model mặc định của Codex") resolve được ra id thật. Không có `priority` → mục đầu danh sách.
 */
export function codexModels(list: readonly CodexCatalogModel[]): ModelInfo[] {
  const shown = list.flatMap((m) => {
    const info = toModelInfo(m);
    return info ? [{ info, priority: m.priority ?? Number.MAX_SAFE_INTEGER }] : [];
  });
  const first = Math.min(...shown.map((m) => m.priority));
  const top = shown.find((m) => m.priority === first);
  return shown.map((m) => (m === top ? { ...m.info, alias: 'default' } : m.info));
}

/** Dự phòng khi không chạy được `codex debug models` — lấy từ catalog ghi ngày 2026-12-09 (codex-cli 0.174.0). */
export const CODEX_STATIC_MODELS: ModelInfo[] = codexModels([
  { slug: 'gpt-6.2-sol', context_window: 500_000 },
  { slug: 'gpt-6.2-astra', context_window: 272_000 },
  { slug: 'gpt-6-luna', context_window: 272_000 },
].map((m) => ({ ...m, supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }, { effort: 'high' }] })));
