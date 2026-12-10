// @vitest-environment jsdom
// T-12-13: Settings › Bảo mật › Khoá audit (F12 R12b) với bridge `audit.*` giả, trong khung thật.
import { act, cleanup, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { AuditBridgeState } from '../src/engine/transport.ts';
import { setFallbackAuditBridge } from '../src/screens/settings/audit-bridge.ts';
import { createFakeAgents } from '../src/screens/settings/fake-agents.ts';
import { createFakeAudit } from '../src/screens/settings/fake-audit.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(() => {
  cleanup();
  setFallbackAuditBridge(null);
});

const NOW = new Date('2026-12-10T03:00:00Z');

async function setup(initial: Partial<AuditBridgeState> = {}) {
  const audit = createFakeAudit(initial, () => NOW);
  setFallbackAuditBridge(audit.bridge);
  const settings = seededSettings({ lastScreen: 'settings', settings: { category: 'security' } });
  const env = await renderInShell({ ...settings.handlers, ...createFakeAgents().handlers });
  const section = within(await screen.findByRole('region', { name: 'Khoá audit' }));
  return { ...env, audit, section, user: userEvent.setup() };
}

describe('Settings › Bảo mật › Khoá audit (T-12-13)', () => {
  it('AC-12-35 (UI): Xoay khoá audit → xác nhận → hiện mã khoá mới, số khoá tăng 1; huỷ thì không xoay', async () => {
    const env = await setup();
    const before = env.audit.current();
    expect(await env.section.findByText('Đang hoạt động')).toBeTruthy();
    expect(env.section.getByText(before.activeKeyId ?? '')).toBeTruthy();
    expect(env.section.getByText('1')).toBeTruthy();
    await env.user.click(env.section.getByRole('button', { name: 'Xoay khoá audit' }));
    await env.user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Huỷ' }));
    expect(env.audit.current().keyCount).toBe(1);
    await env.user.click(env.section.getByRole('button', { name: 'Xoay khoá audit' }));
    await env.user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Xoay khoá' }));
    const after = env.audit.current();
    expect(after.keyCount).toBe(2);
    expect(after.activeKeyId).not.toBe(before.activeKeyId);
    expect(await env.section.findByText(after.activeKeyId ?? '')).toBeTruthy();
    expect(env.section.getByText('2')).toBeTruthy();
    expect(env.section.getByText('Đã xoay khoá audit.')).toBeTruthy();
  });

  it('F12 R12b: active_key_lost → báo lỗi + mã khoá / số khoá; không xoay được, Settings không tự gọi resetKey (T-16-17)', async () => {
    const env = await setup({ status: 'active_key_lost', keyCount: 2 });
    expect(await env.section.findByRole('alert')).toBeTruthy();
    expect(env.section.getByText('Chưa ghi được nhật ký audit cho tới khi tạo khoá mới.')).toBeTruthy();
    expect(env.section.getByText('2')).toBeTruthy();
    expect(env.section.queryAllByRole('button')).toHaveLength(0);
    expect(env.audit.resets).toEqual([]);
  });

  it('F12 R12b: no_safe_storage → chỉ báo lỗi + hướng xử lý, không có nút tạo / xoay khoá; NFR-10 JA', async () => {
    const env = await setup({ status: 'no_safe_storage', keyCount: 0 });
    expect(await env.section.findByText('Không dùng được kho khoá an toàn của hệ điều hành')).toBeTruthy();
    expect(env.section.queryAllByRole('button')).toHaveLength(0);
    await act(() => env.i18n.changeLanguage('ja'));
    expect(screen.getByRole('heading', { name: '監査キー' })).toBeTruthy();
    expect(screen.getByText('OS の安全なキー保管庫を使用できません')).toBeTruthy();
  });

  it('AC-12-36 (UI): màn chỉ hiện id khoá, ngày tạo, số khoá — không có trường vật liệu khoá', async () => {
    const env = await setup();
    await env.section.findByText('Đang hoạt động');
    const terms = env.section.getAllByRole('term').map((el) => el.textContent);
    expect(terms).toEqual(['Mã khoá đang dùng', 'Ngày tạo', 'Số khoá trong keyring']);
    expect(Object.keys(await env.audit.bridge.state()).sort()).toEqual(['activeKeyId', 'createdAt', 'keyCount', 'status']);
  });

  it('F12 R12b: không có bridge (trình duyệt) → báo chỉ quản lý được trong app desktop', async () => {
    setFallbackAuditBridge(null);
    const settings = seededSettings({ lastScreen: 'settings', settings: { category: 'security' } });
    await renderInShell({ ...settings.handlers, ...createFakeAgents().handlers });
    expect(await screen.findByText('Khoá audit chỉ quản lý được trong app desktop.')).toBeTruthy();
  });
});
