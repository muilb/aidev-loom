// @vitest-environment jsdom
// T-12-13: Settings › Bảo mật › Khoá audit (F12 R12b) với bridge `audit.*` giả gắn vào `window.aidev.audit`, trong
// khung thật — trạng thái + hộp "Tạo khoá mới" dùng chung với banner của khung (T-16-17).
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { AuditBridgeState } from '../src/engine/transport.ts';
import { createFakeAgents } from '../src/screens/settings/fake-agents.ts';
import { createFakeAudit } from '../src/screens/settings/fake-audit.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

type BridgeHolder = { aidev?: unknown };

afterEach(() => {
  cleanup();
  delete (window as BridgeHolder).aidev;
});

const NOW = new Date('2026-12-10T03:00:00Z');

async function setup(initial: Partial<AuditBridgeState> = {}) {
  const audit = createFakeAudit(initial, () => NOW);
  (window as BridgeHolder).aidev = { audit: audit.bridge };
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

  it('F12 R12b, AC-12-42: active_key_lost → "Tạo khoá mới" mở hộp chung của khung (lý do tự do) → resetKey(lý do)', async () => {
    const env = await setup({ status: 'active_key_lost', keyCount: 2 });
    expect(await env.section.findByRole('alert')).toBeTruthy();
    expect(env.section.getByText('2')).toBeTruthy();
    expect(env.section.queryByRole('button', { name: 'Xoay khoá audit' })).toBeNull();
    await env.user.click(env.section.getByRole('button', { name: 'Tạo khoá mới' }));
    const dialog = within(await screen.findByRole('alertdialog', { name: 'Tạo khoá audit mới?' }));
    await env.user.type(dialog.getByRole('textbox', { name: /Lý do/ }), '  Cài lại Windows  ');
    await env.user.click(dialog.getByRole('button', { name: 'Tạo khoá mới' }));
    await waitFor(() => expect(env.audit.resets).toEqual(['Cài lại Windows']));
    expect(await env.section.findByText('Đang hoạt động')).toBeTruthy();
    expect(env.section.getByText('3')).toBeTruthy();
  });

  it('F12 R12b: engine không chạy → Xoay khoá báo "thử lại sau", khoá giữ nguyên; engine chạy lại thì xoay được; JA', async () => {
    const env = await setup();
    const before = env.audit.current();
    env.audit.setEngineUp(false);
    const rotate = async (confirm: string): Promise<void> => {
      await env.user.click(env.section.getByRole('button', { name: /Xoay khoá audit|監査キーをローテーション/ }));
      await env.user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: confirm }));
    };
    await rotate('Xoay khoá');
    expect(await env.section.findByText('Engine đang không chạy, thử lại sau.')).toBeTruthy();
    expect(env.section.queryByText(/Không thực hiện được/)).toBeNull();
    expect(env.audit.current()).toEqual(before);
    await act(() => env.i18n.changeLanguage('ja'));
    expect(env.section.getByText('エンジンが停止中です。しばらくしてから再試行してください。')).toBeTruthy();
    await act(() => env.i18n.changeLanguage('vi'));
    env.audit.setEngineUp(true);
    await rotate('Xoay khoá');
    expect(await env.section.findByText('Đã xoay khoá audit.')).toBeTruthy();
    expect(env.audit.current().keyCount).toBe(2);
  });

  it('F12 R12b: engine không chạy → hộp "Tạo khoá mới" báo "thử lại sau", giữ hộp và lý do đã nhập', async () => {
    const env = await setup({ status: 'active_key_lost', keyCount: 2 });
    env.audit.setEngineUp(false);
    await env.user.click(await env.section.findByRole('button', { name: 'Tạo khoá mới' }));
    const dialog = within(await screen.findByRole('alertdialog', { name: 'Tạo khoá audit mới?' }));
    await env.user.type(dialog.getByRole('textbox', { name: /Lý do/ }), 'Cài lại Windows');
    await env.user.click(dialog.getByRole('button', { name: 'Tạo khoá mới' }));
    expect(await dialog.findByText('Engine đang không chạy, thử lại sau.')).toBeTruthy();
    expect(dialog.queryByText(/Không tạo được khoá mới/)).toBeNull();
    expect(env.audit.resets).toEqual([]);
    expect(dialog.getByRole('textbox', { name: /Lý do/ })).toHaveProperty('value', 'Cài lại Windows');
    env.audit.setEngineUp(true);
    await env.user.click(dialog.getByRole('button', { name: 'Tạo khoá mới' }));
    await waitFor(() => expect(env.audit.resets).toEqual(['Cài lại Windows']));
  });

  it('F12 R12b: no_safe_storage → chỉ báo lỗi + hướng xử lý, không có nút tạo / xoay khoá; NFR-10 JA', async () => {
    const env = await setup({ status: 'no_safe_storage', keyCount: 0 });
    expect(await env.section.findByText('Không dùng được kho khoá an toàn của hệ điều hành')).toBeTruthy();
    expect(env.section.queryAllByRole('button')).toHaveLength(0);
    await act(() => env.i18n.changeLanguage('ja'));
    expect(screen.getByRole('heading', { name: '監査キー' })).toBeTruthy();
    expect(screen.getByText('OS の安全なキー保管庫を使用できません')).toBeTruthy();
  });

  it('AC-13-17: trên Ubuntu, no_safe_storage → chỉ cách cài và mở khoá kho, không có nút tạo / xoay khoá; có bản JA', async () => {
    const env = await setup({ status: 'no_safe_storage', keyCount: 0, help: 'linux' });
    const hint = (await env.section.findByText(/gnome-keyring/)).textContent ?? '';
    for (const part of ['Kho đang khoá', 'mở lại app', 'chưa chạy được session và chưa nối được trạm']) expect(hint).toContain(part);
    expect(env.section.queryAllByRole('button')).toHaveLength(0);
    await act(() => env.i18n.changeLanguage('ja'));
    expect(env.section.getByText(/sudo apt install gnome-keyring/).textContent).toContain('ロックされている場合');
  });

  it('AC-12-36 (UI): màn chỉ hiện id khoá, ngày tạo, số khoá — không có trường vật liệu khoá', async () => {
    const env = await setup();
    await env.section.findByText('Đang hoạt động');
    const terms = env.section.getAllByRole('term').map((el) => el.textContent);
    expect(terms).toEqual(['Mã khoá đang dùng', 'Ngày tạo', 'Số khoá trong keyring']);
    expect(Object.keys(await env.audit.bridge.state()).sort()).toEqual(['activeKeyId', 'createdAt', 'keyCount', 'status']);
  });

  it('F12 R12b: không có bridge (trình duyệt) → báo chỉ quản lý được trong app desktop', async () => {
    const settings = seededSettings({ lastScreen: 'settings', settings: { category: 'security' } });
    await renderInShell({ ...settings.handlers, ...createFakeAgents().handlers });
    expect(await screen.findByText('Khoá audit chỉ quản lý được trong app desktop.')).toBeTruthy();
  });
});
