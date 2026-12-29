// T-16-39: `ui.projectWindows` — vị trí riêng của từng cửa sổ project (F16 R25).
import { describe, expect, it } from 'vitest';
import {
  applyUiPatch, PROJECT_WINDOWS_MAX, ProjectWindowSchema, SettingsPatchSchema, type UiSettings, UiSettingsPatchSchema, UiSettingsSchema,
} from '../src/index.ts';

const P1 = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D4';
const P2 = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D5';
const SID = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D3';

/** Dữ liệu lưu trước T-16-39: không có `projectWindows`. */
const old: UiSettings = {
  lastScreen: 'sessions',
  selectedProjectId: null,
  sidebar: {},
  collapsedProjects: [],
  sessions: { view: 'empty', openSessionId: null },
  projects: { projectId: null, tab: 'overview' },
  settings: { category: 'general' },
  lastWorkflow: {},
  workflows: { projectId: null, workflow: null },
  memory: { projectId: null },
  audit: { projectId: null },
};

const full = {
  open: true,
  lastScreen: 'sessions',
  sidebar: { sessions: { width: 280, hidden: false } },
  sessions: { view: 'session', openSessionId: SID },
  projects: { tab: 'checks' },
  workflows: { workflow: { source: 'project', id: 'implement' } },
};

const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`01JBZ8Q3W5V6X7Y8Z9A0B1${String(i).padStart(4, '0')}`, { open: false }]));

describe('T-16-39 ui.projectWindows (F16 R25)', () => {
  it('dữ liệu cũ không có projectWindows vẫn đọc được, không tự thêm khoá', () => {
    expect(UiSettingsSchema.parse(old)).toEqual(old);
  });

  it('lưu theo projectId, vị trí riêng từng cửa sổ; khoá vị trí vắng vẫn hợp lệ', () => {
    const ui = { ...old, projectWindows: { [P1]: full, [P2]: { open: false } } };
    expect(UiSettingsSchema.parse(ui)).toEqual(ui);
    expect(UiSettingsSchema.safeParse({ ...old, projectWindows: { 'web-shop': { open: true } } }).success).toBe(false);
  });

  it('thiếu open, màn Settings, projectId trong vị trí hoặc khoá lạ → từ chối', () => {
    for (const bad of [{}, { ...full, lastScreen: 'settings' }, { ...full, projects: { projectId: P1, tab: 'checks' } }, { ...full, x: 1 }]) {
      expect(ProjectWindowSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('patch: từng project, từng khoá, null = xoá; khoá ui khác như cũ', () => {
    const ok = (ui: unknown) => SettingsPatchSchema.safeParse({ ui }).success;
    expect(ok({ projectWindows: { [P1]: { open: false } } })).toBe(true);
    expect(ok({ projectWindows: { [P1]: { lastScreen: 'memory' }, [P2]: null } })).toBe(true);
    expect(ok({ projectWindows: { [P1]: { lastScreen: 'settings' } } })).toBe(false);
    expect(ok({ projectWindows: { [P1]: { x: 1 } } })).toBe(false);
    expect(ok({ lastScreen: 'audit' })).toBe(true);
    expect(ok({ x: 1 })).toBe(false);
    // `null` chỉ có nghĩa trong patch, không lưu được.
    expect(UiSettingsSchema.safeParse({ ...old, projectWindows: { [P1]: null } }).success).toBe(false);
  });

  it('applyUiPatch: hai cửa sổ lưu xen kẽ không ghi đè nhau; null xoá; mục mới thiếu open → false', () => {
    const start = UiSettingsSchema.parse({ ...old, projectWindows: { [P1]: full } });
    const a = applyUiPatch(start, { projectWindows: { [P2]: { open: true } } });
    const b = applyUiPatch(a, { projectWindows: { [P1]: { lastScreen: 'memory' } }, lastScreen: 'audit' });
    expect(b.projectWindows).toEqual({ [P1]: { ...full, lastScreen: 'memory' }, [P2]: { open: true } });
    expect(b.lastScreen).toBe('audit');
    expect(applyUiPatch(b, { projectWindows: { [P1]: null } }).projectWindows).toEqual({ [P2]: { open: true } });
    expect(applyUiPatch(old, { projectWindows: { [P1]: { lastScreen: 'audit' } } }).projectWindows).toEqual({ [P1]: { open: false, lastScreen: 'audit' } });
    expect(applyUiPatch(old, { lastScreen: 'audit' })).toEqual({ ...old, lastScreen: 'audit' });
    expect(start.projectWindows).toEqual({ [P1]: full });
  });

  it('trần số mục ở cả dữ liệu lưu và patch', () => {
    expect(UiSettingsPatchSchema.safeParse({ projectWindows: many(PROJECT_WINDOWS_MAX) }).success).toBe(true);
    expect(UiSettingsPatchSchema.safeParse({ projectWindows: many(PROJECT_WINDOWS_MAX + 1) }).success).toBe(false);
    expect(UiSettingsSchema.safeParse({ ...old, projectWindows: many(PROJECT_WINDOWS_MAX + 1) }).success).toBe(false);
  });
});
