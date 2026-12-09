// Profile endpoint của Jev (F14 R1). Package DUY NHẤT biết URL / tên biến khoá (01 §3.1).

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
  defaultModel: 'jev-latest',
  // GET /v1/models chỉ liệt kê alias (jev-latest, jev-preview); tên bản đầy đủ `jev-1.14.0` vẫn gọi được (S10).
  pinnedModel: 'jev-1.14.0',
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
