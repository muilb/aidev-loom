// Profile endpoint của Jev (F14 R1). Package DUY NHẤT biết URL / tên biến khoá (01 §3.1).
import { PINNED_MODEL_PATTERNS } from '@aidev/contracts';

/** Bản model ghim của profile `typesafe` — hằng số trong adapter (F14 R1, R3, ADR-010). Đổi = PR riêng + eval + ADR. */
export const PINNED_MODEL = 'jev-1.14.0';
/** Alias trôi theo bản mới — CHỈ cho playground `decision.test` (R1, R21). */
export const LATEST_ALIAS = 'jev-latest';

export type JevProfileId = 'typesafe' | 'aimlapi';

export interface JevProfile {
  id: JevProfileId;
  displayName: string;
  /** POST: hỏi. */
  decideUrl: string;
  /** GET: kiểm khoá, không tốn token. */
  modelsUrl: string;
  /** Alias mặc định nếu caller không ghim. */
  defaultModel: string;
  /** Bản ghim đã đo ở S10 (ADR-010). */
  pinnedModel: string;
  /** Tên biến môi trường chứa khoá (aimlapi: cấu hình được). */
  envKey: string;
  /** Đã xác nhận bằng fixture ghi từ API thật chưa (S10). */
  verified: boolean;
}

export const TYPESAFE: JevProfile = {
  id: 'typesafe',
  displayName: 'TypeSafe (trực tiếp)',
  decideUrl: 'https://api.typesafe.ai/v1/systemone',
  modelsUrl: 'https://api.typesafe.ai/v1/models',
  defaultModel: LATEST_ALIAS,
  // GET /v1/models chỉ liệt kê alias (jev-latest, jev-preview); tên bản đầy đủ `jev-1.14.0` vẫn gọi được (S10).
  pinnedModel: PINNED_MODEL,
  envKey: 'TYPESAFE_API_KEY',
  verified: true,
};

export const AIMLAPI: JevProfile = {
  id: 'aimlapi',
  displayName: 'AI/ML API',
  decideUrl: 'https://api.aimlapi.com/v1/decisions',
  modelsUrl: 'https://api.aimlapi.com/v1/models',
  defaultModel: 'typesafe/jev',
  pinnedModel: 'typesafe/jev-1.14',
  envKey: 'AIMLAPI_API_KEY',
  // Chưa có khoá để ghi fixture thật — schema lấy từ tài liệu AIML (S10: đang chờ Owner đặt AIMLAPI_API_KEY).
  verified: false,
};

export function profileById(id: JevProfileId, envKeyOverride?: string): JevProfile {
  const base = id === 'typesafe' ? TYPESAFE : AIMLAPI;
  return envKeyOverride ? { ...base, envKey: envKeyOverride } : base;
}

/**
 * R3, AC-14-20: model gửi đi phải là bản ghim đầy đủ của profile (`jev-1.14.0`). Tên rút gọn (`jev-1.14` — Jev trả 400)
 * hay alias (`jev-latest`) là lỗi cấu hình, phát hiện TRƯỚC khi gửi. Alias của profile chỉ hợp lệ khi `allowLatest`
 * (provider dựng riêng cho `decision.test`, R21). Trả lý do lỗi, hoặc `undefined` nếu hợp lệ.
 */
export function modelProblem(profile: JevProfile, model: string, allowLatest = false): string | undefined {
  if (PINNED_MODEL_PATTERNS[profile.id].test(model)) return undefined;
  if (model === profile.defaultModel) return allowLatest ? undefined : `model ${profile.defaultModel} chỉ dùng cho "Thử câu hỏi" — cấu hình bản ghim (vd. ${profile.pinnedModel})`;
  return `model "${model.slice(0, 60)}" không phải bản ghim đầy đủ của profile ${profile.id} (vd. ${profile.pinnedModel})`;
}
