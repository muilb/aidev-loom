// Quy tắc nhập của Settings › Jev (F12 R18, F14 R1–R3; T-12-39), thuần. Khoảng và mẫu lấy từ contracts; engine kiểm lại lúc lưu.
import {
  DECISION_CALLS_PER_SESSION,
  DECISION_TIMEOUT_MS,
  DEFAULT_DECISIONS_APP_SETTINGS,
  DEFAULT_DECISION_KEY_ENV,
  DecisionKeyEnvSchema,
  PINNED_MODEL_PATTERNS,
  type ApiInput,
  type DecisionProfile,
  type DecisionsAppSettings,
} from '@aidev/contracts';

/** Bản ghim của từng profile (F14 R1), điền sẵn khi đổi profile: `decisions.status` không trả danh sách model. */
export const PINNED_MODELS: Readonly<Record<DecisionProfile, string>> = {
  typesafe: DEFAULT_DECISIONS_APP_SETTINGS.model,
  aimlapi: 'typesafe/jev-1.14',
};
export const TIMEOUT_SECONDS = { min: DECISION_TIMEOUT_MS.min / 1000, max: DECISION_TIMEOUT_MS.max / 1000 } as const;

/**
 * Host nhận dữ liệu của từng profile (F12 R19, F14 R1). Không API nào trả host và UI chỉ import contracts, nên chép ở đây;
 * test so với `decision-jev/src/profiles.ts` để hai bên không lệch.
 */
export const JEV_HOSTS: Readonly<Record<DecisionProfile, string>> = {
  typesafe: 'api.typesafe.ai',
  aimlapi: 'api.aimlapi.com',
};

/** Ô đã sửa, đúng như người dùng gõ; khoá vắng = chưa sửa. */
export interface JevDraft {
  profile?: DecisionProfile;
  keyEnv?: string;
  model?: string;
  timeout?: string;
  calls?: string;
}
export type JevField = Exclude<keyof JevDraft, 'profile'>;
type JevPatch = Partial<Pick<DecisionsAppSettings, 'profile' | 'keyEnv' | 'model' | 'timeoutMs' | 'callsPerSession'>>;

export const isKeyEnvName = (v: string): boolean => DecisionKeyEnvSchema.safeParse(v.trim()).success;

/**
 * Tên biến hợp lệ nhưng trông giống giá trị khoá: có chữ thường, hoặc dài hơn 32 ký tự. Tên biến môi trường theo thói quen
 * viết hoa và ngắn (`TYPESAFE_API_KEY` 16 ký tự); khoá API thường trộn hoa / thường và dài. Chỉ để hỏi lại, không chặn.
 */
const KEY_ENV_USUAL_MAX = 32;
export const looksLikeKey = (name: string): boolean => /[a-z]/.test(name) || name.length > KEY_ENV_USUAL_MAX;

/** AIML API với tên biến mặc định của TypeSafe: engine đọc biến riêng của AIML API (`jevKeyEnv`), không dùng tên đang ghi. */
export const usesOtherKeyEnv = (profile: DecisionProfile, keyEnv: string): boolean => profile === 'aimlapi' && keyEnv.trim() === DEFAULT_DECISION_KEY_ENV;

/** Mẫu model khác nhau theo profile → đổi profile thì thay luôn model; về lại profile đang lưu thì bỏ cả hai phần sửa. */
export function withProfile(draft: JevDraft, profile: DecisionProfile, saved: DecisionsAppSettings): JevDraft {
  const { profile: _p, model: _m, ...rest } = draft;
  return profile === saved.profile ? rest : { ...rest, profile, model: PINNED_MODELS[profile] };
}

const wholeIn = (v: string, { min, max }: { min: number; max: number }): number | null => {
  const n = /^\d{1,6}$/.test(v.trim()) ? Number(v) : NaN;
  return n >= min && n <= max ? n : null;
};

/** Ô sai và patch chỉ gồm khoá thật sự đổi (không ghi đè khoá cửa sổ khác vừa sửa); không có gì đổi → `patch: null`. */
export function checkJev(draft: JevDraft, saved: DecisionsAppSettings): { invalid: ReadonlySet<JevField>; patch: JevPatch | null } {
  const invalid = new Set<JevField>();
  const patch: JevPatch = {};
  const profile = draft.profile ?? saved.profile;
  if (profile !== saved.profile) patch.profile = profile;
  if (draft.keyEnv !== undefined) {
    const v = draft.keyEnv.trim();
    if (!isKeyEnvName(v)) invalid.add('keyEnv');
    else if (v !== saved.keyEnv) patch.keyEnv = v;
  }
  if (draft.model !== undefined) {
    const v = draft.model.trim();
    if (!PINNED_MODEL_PATTERNS[profile].test(v)) invalid.add('model');
    else if (v !== saved.model) patch.model = v;
  }
  if (draft.timeout !== undefined) {
    const n = wholeIn(draft.timeout, TIMEOUT_SECONDS);
    if (n === null) invalid.add('timeout');
    else if (n * 1000 !== saved.timeoutMs) patch.timeoutMs = n * 1000;
  }
  if (draft.calls !== undefined) {
    const n = wholeIn(draft.calls, DECISION_CALLS_PER_SESSION);
    if (n === null) invalid.add('calls');
    else if (n !== saved.callsPerSession) patch.callsPerSession = n;
  }
  return { invalid, patch: Object.keys(patch).length > 0 ? patch : null };
}

/** Engine từ chối tên biến khoá (#330): lỗi hiện ngay tại ô. */
const KEY_ENV_REASONS = ['decision_key_env_is_value', 'decision_key_env_reserved'] as const;
export type KeyEnvReason = (typeof KEY_ENV_REASONS)[number];
export const keyEnvReason = (reason: string | undefined): KeyEnvReason | null => KEY_ENV_REASONS.find((r) => r === reason) ?? null;

/** Câu hỏi cố định của "Gửi câu hỏi thử": ngắn để tốn ít token, không có dữ liệu của project. */
export const PROBE: ApiInput<'decision.test'> = { state: 'Hello.', question: { type: 'noul', instructions: 'Is the text a greeting?' }, model: 'pinned' };
