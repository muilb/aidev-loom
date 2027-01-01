// Cấu hình project Phase 2 trong `projects.settings_json` (T-12-14; F12 R3c, R3d, R6b, R15, R16, R19).
// Đọc: từng khoá kiểm riêng theo `ProjectSettingsV2Schema`, khoá thiếu / sai → mặc định của khoá đó (không bỏ cả cấu hình).
// Ghi: `project.update.settings` là merge-patch (`applyProjectSettingsPatch` của contracts); kết quả kiểm lại toàn bộ.
import {
  ApiFailure, DEFAULT_PROJECT_SETTINGS, ProjectSettingsV2Schema, type ProjectSettingsPatch, type ProjectSettingsV2, apiError,
  applyProjectSettingsPatch, type SettingsChangedPayload, zodFieldErrors,
} from '@aidev/contracts';
import type { EventInput } from '@aidev/kernel';

type SettingsKey = keyof ProjectSettingsV2;
const KEYS = Object.keys(ProjectSettingsV2Schema.shape) as SettingsKey[];

/** Đọc cấu hình đã lưu: khoá nào sai schema (bản cũ, sửa tay) thì riêng khoá đó về mặc định. */
export function parseProjectSettings(raw: unknown): ProjectSettingsV2 {
  const src = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out = structuredClone(DEFAULT_PROJECT_SETTINGS) as Record<SettingsKey, unknown>;
  for (const k of KEYS) {
    if (!(k in src)) continue;
    const r = ProjectSettingsV2Schema.shape[k].safeParse(src[k]);
    if (r.success) out[k] = r.data;
  }
  return out as ProjectSettingsV2;
}

/** Áp merge-patch rồi kiểm lại; sai → `invalid_input` kèm `fieldErrors` theo đường dẫn `settings.<khoá>` (lỗi tại trường). */
export function patchProjectSettings(cur: ProjectSettingsV2, patch: ProjectSettingsPatch): ProjectSettingsV2 {
  const next = ProjectSettingsV2Schema.safeParse(applyProjectSettingsPatch(cur, patch));
  if (next.success) return next.data;
  const fieldErrors = Object.fromEntries(Object.entries(zodFieldErrors(next.error)).map(([k, v]) => [`settings.${k}`, v]));
  throw new ApiFailure(apiError('invalid_input', 'Cấu hình project không hợp lệ', { reason: 'project_settings_invalid', fieldErrors }));
}

/** So sánh giá trị JSON không phụ thuộc thứ tự khoá. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'undefined';
}
const same = (a: unknown, b: unknown) => stable(a) === stable(b);
/** Trần khoá của `SettingsChangedPayloadSchema` dạng `{keys}`. */
const KEYS_PER_EVENT = 50;

/** Tên khoá trong `settings_changed {keys}` của thay đổi không thuộc bảo mật: có id project để biết project nào. */
export const projectSettingKey = (projectId: string, key: string) => `project.${projectId}.${key}`;

/**
 * Event cho thay đổi cấu hình (F12 R15, R16, R19; `SettingsChangedPayloadSchema`):
 * - `readScope`, `allowUnscopedProviders`, `decisions` → mỗi khoá một `settings_changed` ghi giá trị cũ / mới;
 * - khoá khác (namespace, sparse, readAllow, workflowSuggest, suggestWorkflow, memory, ghi đè vai trò) → một `settings_changed {keys}`.
 * Không đổi gì → không có event.
 */
export function settingsChangeEvents(projectId: string, before: ProjectSettingsV2, after: ProjectSettingsV2): EventInput[] {
  const out: EventInput[] = [];
  const valued = (key: string, b: unknown, a: unknown) =>
    out.push({ type: 'settings_changed', actor: 'user', payload: { projectId, key, before: b, after: a } as SettingsChangedPayload });
  if (before.readScope !== after.readScope) valued('project.readScope', before.readScope, after.readScope);
  if (before.allowUnscopedProviders !== after.allowUnscopedProviders) {
    valued('project.allowUnscopedProviders', before.allowUnscopedProviders, after.allowUnscopedProviders);
  }
  if (!same(before.decisions, after.decisions)) valued('project.decisions', before.decisions, after.decisions);
  const keys: string[] = [];
  for (const k of ['namespace', 'sparse', 'readAllow', 'workflowSuggest', 'suggestWorkflow', 'memory'] as const) {
    if (!same(before[k], after[k])) keys.push(projectSettingKey(projectId, k));
  }
  const roles = new Set([...Object.keys(before.agents.roles), ...Object.keys(after.agents.roles)]);
  for (const role of [...roles].sort()) {
    const b = (before.agents.roles as Record<string, unknown>)[role];
    const a = (after.agents.roles as Record<string, unknown>)[role];
    if (!same(b, a)) keys.push(projectSettingKey(projectId, `agents.roles.${role}`));
  }
  // `{keys}` tối đa 50 khoá mỗi event → chia lô (nhiều vai trò tuỳ chỉnh cùng đổi).
  for (let i = 0; i < keys.length; i += KEYS_PER_EVENT) {
    out.push({ type: 'settings_changed', actor: 'user', payload: { keys: keys.slice(i, i + KEYS_PER_EVENT) } });
  }
  return out;
}
