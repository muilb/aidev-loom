// Nhãn vai trò VI / JA (Q7 của plan F12, F12 R6c): `label` là chuỗi (dạng cũ, vẫn hợp lệ) hoặc `{vi?, ja?}` (ít nhất một ô), ở cấp app
// (`RoleDefinitionSchema`, `settings.agents.customRoles`, `role.save`), `.aidev/roles.yaml` và `roles.list`.
import { describe, expect, it } from 'vitest';
import {
  AgentSettingsSchema,
  DEFAULT_ROLE_ASSIGNMENTS,
  RoleDefinitionSchema,
  RoleLabelSchema,
  RoleListItemSchema,
  RolesYamlSchema,
  roleLabelText,
  rolesFromYaml,
} from '../src/index.ts';

const VI_JA = { vi: 'Viết test', ja: 'テスト作成' };

describe('RoleLabelSchema (Q7 của plan F12)', () => {
  it('nhận chuỗi và {vi?, ja?} có ít nhất một ô; từ chối object rỗng, chuỗi rỗng, quá 60 ký tự, khoá lạ', () => {
    for (const ok of ['Tester', VI_JA, { vi: 'Chỉ VI' }, { ja: 'テストのみ' }]) expect(RoleLabelSchema.safeParse(ok).success).toBe(true);
    for (const bad of ['', ' ', 'x'.repeat(61), {}, { ja: '' }, { vi: '' }, { vi: 'a', ja: '' }, { vi: 'a', en: 'b' }, { vi: 'x'.repeat(61) }, 1, null]) {
      expect(RoleLabelSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('roleLabelText: ngôn ngữ đang dùng trước, thiếu thì ô kia; nhãn chuỗi giữ nguyên với mọi ngôn ngữ', () => {
    expect(roleLabelText(VI_JA, 'ja')).toBe('テスト作成');
    expect(roleLabelText(VI_JA, 'vi')).toBe('Viết test');
    expect(roleLabelText({ vi: 'Chỉ VI' }, 'ja')).toBe('Chỉ VI');
    expect(roleLabelText({ ja: 'テストのみ' }, 'vi')).toBe('テストのみ');
    expect(roleLabelText({ ja: 'テストのみ' }, 'ja')).toBe('テストのみ');
    expect(roleLabelText(VI_JA, 'en')).toBe('Viết test');
    expect(roleLabelText('Tester', 'ja')).toBe('Tester');
  });
});

describe('nhãn VI / JA ở định nghĩa vai trò, cài đặt app, roles.yaml, roles.list', () => {
  it('RoleDefinition: dạng cũ (chuỗi) và dạng mới parse ra nguyên dạng, không đổi dạng', () => {
    const old = { id: 'tester', base: 'implementer', label: 'Tester' };
    const neu = { id: 'tester', base: 'implementer', label: VI_JA };
    expect(RoleDefinitionSchema.parse(old)).toEqual(old);
    expect(RoleDefinitionSchema.parse(neu)).toEqual(neu);
  });

  it('settings.agents.customRoles cũ (nhãn chuỗi) vẫn hợp lệ, trộn được với nhãn mới', () => {
    const agents = {
      roles: DEFAULT_ROLE_ASSIGNMENTS,
      customRoles: [
        { id: 'tester', base: 'implementer', label: 'Tester' },
        { id: 'db-reviewer', base: 'reviewer', label: { vi: 'Review CSDL', ja: 'DBレビュー' } },
      ],
    };
    const r = AgentSettingsSchema.safeParse(agents);
    expect(r.success).toBe(true);
  });

  it('.aidev/roles.yaml: nhãn chuỗi (file cũ) và {vi, ja} đều đọc được, rolesFromYaml giữ nguyên dạng', () => {
    const file = RolesYamlSchema.parse({
      schema: 'aidev/roles@1',
      roles: {
        tester: { base: 'implementer', label: 'Viết test', chain: ['claude/sonnet'] },
        'db-reviewer': { base: 'reviewer', label: { vi: 'Review CSDL', ja: 'DBレビュー' } },
      },
    });
    expect(rolesFromYaml(file).map((r) => r.label)).toEqual(['Viết test', { vi: 'Review CSDL', ja: 'DBレビュー' }]);
    const bad = { schema: 'aidev/roles@1', roles: { x1: { base: 'implementer', label: {} } } };
    expect(RolesYamlSchema.safeParse(bad).success).toBe(false);
  });

  it('roles.list: label nhận chuỗi, {vi, ja} và null (vai trò gốc)', () => {
    const item = { id: 'tester', base: 'implementer', source: 'app', projectId: null, chain: null, overridesApp: false, workflowsUsing: 0, overriddenBy: [], uncommitted: false };
    for (const label of ['Tester', VI_JA, null]) expect(RoleListItemSchema.safeParse({ ...item, label }).success).toBe(true);
    expect(RoleListItemSchema.safeParse({ ...item, label: { ja: 'テスト' } }).success).toBe(true);
    expect(RoleListItemSchema.safeParse({ ...item, label: {} }).success).toBe(false);
  });
});
