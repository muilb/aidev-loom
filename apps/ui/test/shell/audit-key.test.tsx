// @vitest-environment jsdom
// T-16-17: banner khoá audit toàn app + hộp "Tạo khoá mới" (F12 R12b, F13 R4b; AC-12-42, AC-13-11 phần UI).
import { ApiFailure, apiError } from '@aidev/contracts';
import { MutationObserver } from '@tanstack/react-query';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { App } from '../../src/app/App.tsx';
import { createFakeEngine } from '../../src/dev/fake-engine.ts';
import type { AuditBridgeState } from '../../src/engine/transport.ts';
import { createQueryClient } from '../../src/engine/query-client.ts';
import { createI18n } from '../../src/i18n/i18n.ts';
import { getScreen } from '../../src/screens/registry.ts';
import { useAuditKeyReset, useAuditKeyState } from '../../src/shell/audit/AuditKeyProvider.tsx';
import { RESET_REASON_MAX, resetReason } from '../../src/shell/audit/useAuditKey.ts';
import { installDomStubs, renderShellApp } from './helpers.tsx';

beforeAll(installDomStubs);

const g = globalThis as { aidev?: unknown };
afterEach(() => {
  cleanup();
  delete g.aidev;
});

const LOST: AuditBridgeState = { status: 'active_key_lost', keyCount: 1 };
const OK: AuditBridgeState = { status: 'ok', activeKeyId: 'k2', createdAt: '2026-12-10T10:00:00.000Z', keyCount: 2 };

/** Bridge `window.aidev.audit` giả (T-16-12 thật nằm ở desktop). */
function stubAudit(initial: AuditBridgeState, opts: { failReset?: boolean } = {}) {
  let current = initial;
  const resets: string[] = [];
  let reads = 0;
  g.aidev = {
    audit: {
      state: async () => {
        reads += 1;
        return current;
      },
      rotateKey: async () => current,
      resetKey: async (reason: string) => {
        resets.push(reason);
        if (opts.failReset) throw { error: apiError('internal', 'reset failed') };
        current = OK;
        return current;
      },
    },
  };
  return { resets, reads: () => reads, set: (s: AuditBridgeState) => (current = s) };
}

// Màn khác (C2) cũng có role=alert → tìm banner theo chữ.
const LOST_TEXT = /Không đọc được khoá audit/;
const activeScreen = () => screen.getByRole('navigation').querySelector('[aria-current="page"]')?.getAttribute('aria-label');

describe('AC-12-42: lý do "Tạo khoá mới"', () => {
  it('bắt buộc, bỏ khoảng trắng đầu cuối, tối đa 500 ký tự', () => {
    expect(resetReason('')).toBeNull();
    expect(resetReason('   \n\t ')).toBeNull();
    expect(resetReason('  máy cũ hỏng ổ  ')).toBe('máy cũ hỏng ổ');
    expect(resetReason('x'.repeat(RESET_REASON_MAX))).toHaveLength(RESET_REASON_MAX);
    expect(resetReason('x'.repeat(RESET_REASON_MAX + 1))).toBeNull();
  });
});

describe('AC-13-11 (UI): khoá audit active_key_lost → banner toàn app + "Tạo khoá mới"', () => {
  it('AC-12-42: nút xác nhận tắt khi lý do rỗng / chỉ khoảng trắng; ô lý do ≤ 500; xác nhận → resetKey(lý do đã bỏ khoảng trắng), banner biến mất', async () => {
    const audit = stubAudit(LOST);
    await renderShellApp('vi');
    expect((await screen.findByText(LOST_TEXT)).getAttribute('role')).toBe('alert');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Tạo khoá mới' }));

    const dialog = await screen.findByRole('alertdialog', { name: 'Tạo khoá audit mới?' });
    expect(dialog.textContent).toContain('không kiểm được chữ ký (MAC)');
    const reason = within(dialog).getByRole('textbox', { name: 'Lý do (bắt buộc)' });
    const confirm = within(dialog).getByRole('button', { name: 'Tạo khoá mới' });
    expect(reason.getAttribute('maxlength')).toBe(String(RESET_REASON_MAX));
    expect(confirm.hasAttribute('disabled')).toBe(true);
    await user.type(reason, '   ');
    expect(confirm.hasAttribute('disabled')).toBe(true);
    await user.type(reason, 'máy cũ hỏng ổ, chuyển máy  ');
    expect(confirm.hasAttribute('disabled')).toBe(false);
    await user.click(confirm);

    expect(audit.resets).toEqual(['máy cũ hỏng ổ, chuyển máy']);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByText(LOST_TEXT)).toBeNull();
  });

  it('resetKey lỗi → hộp thoại ở lại, báo lỗi, bấm lại được', async () => {
    const audit = stubAudit(LOST, { failReset: true });
    await renderShellApp('vi');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Tạo khoá mới' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.type(within(dialog).getByRole('textbox'), 'thử');
    await user.click(within(dialog).getByRole('button', { name: 'Tạo khoá mới' }));
    expect(await within(dialog).findByText(/Không tạo được khoá mới/)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Tạo khoá mới' }).hasAttribute('disabled')).toBe(false);
    expect(audit.resets).toEqual(['thử']);
  });

  it('no_safe_storage → chỉ báo lỗi + hướng xử lý, không có nút tạo khoá; mở Settings › Bảo mật', async () => {
    stubAudit({ status: 'no_safe_storage', keyCount: 0 });
    await renderShellApp('ja');
    expect((await screen.findByText(/安全なキー保管庫/)).getAttribute('role')).toBe('alert');
    expect(screen.queryByRole('button', { name: '新しいキーを作成' })).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: '設定 › セキュリティを開く' }));
    expect(activeScreen()).toBe('設定');
  });

  it('AC-13-17: trên Ubuntu, no_safe_storage → nói về kho khoá của Ubuntu và trạm, không có nút tạo khoá', async () => {
    stubAudit({ status: 'no_safe_storage', keyCount: 0, help: 'linux' });
    await renderShellApp('vi');
    const text = (await screen.findByText(/Kho khoá của Ubuntu/)).textContent ?? '';
    expect(text).toContain('chưa nối được trạm');
    expect(screen.queryByText(/Windows/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Tạo khoá mới' })).toBeNull();
  });

  it('khoá ok hoặc không có bridge → không có banner', async () => {
    stubAudit(OK);
    await renderShellApp('vi');
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(screen.queryByText(LOST_TEXT)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mở Settings › Bảo mật' })).toBeNull();
    cleanup();
    delete g.aidev;
    await renderShellApp('vi');
    expect(screen.queryByRole('button', { name: 'Mở Settings › Bảo mật' })).toBeNull();
  });

  it('command trả audit_unavailable → mở Settings › Bảo mật và đọc lại trạng thái khoá', async () => {
    const audit = stubAudit(OK);
    const client = createQueryClient();
    render(<App engine={createFakeEngine()} i18n={createI18n('vi')} queryClient={client} />);
    await screen.findByRole('navigation');
    const readsBefore = audit.reads();
    audit.set(LOST);
    const failing = new MutationObserver(client, {
      mutationFn: () => Promise.reject(new ApiFailure(apiError('audit_unavailable', 'no audit', { reason: 'active_key_lost' }))),
    });
    await act(() => failing.mutate().catch(() => undefined));
    expect(activeScreen()).toBe('Settings');
    expect(audit.reads()).toBeGreaterThan(readsBefore);
    expect(await screen.findByText(LOST_TEXT)).toBeTruthy();
  });
});

/** Màn Settings thử (như Settings › Bảo mật của D): đọc trạng thái + mở hộp reset dùng chung. */
function SecurityProbe() {
  const state = useAuditKeyState();
  const reset = useAuditKeyReset();
  return (
    <section>
      <output aria-label="audit-status">{state?.status ?? 'none'}</output>
      <button type="button" onClick={reset.open}>
        settings-reset
      </button>
    </section>
  );
}

describe('AC-12-42: một hộp "Tạo khoá mới" dùng chung (banner + Settings › Bảo mật)', () => {
  it('useAuditKeyReset().open() từ màn khác mở cùng hộp; reset xong mọi nơi thấy trạng thái mới', async () => {
    const audit = stubAudit(LOST);
    const def = getScreen('settings');
    const original = def.component;
    (def as { component: unknown }).component = SecurityProbe;
    try {
      await renderShellApp('vi', { initialScreen: 'settings' });
      expect((await screen.findByRole('status', { name: 'audit-status' })).textContent).toBe('active_key_lost');
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'settings-reset' }));
      expect(screen.getAllByRole('alertdialog')).toHaveLength(1);
      await user.type(screen.getByRole('textbox', { name: 'Lý do (bắt buộc)' }), 'đổi máy');
      await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Tạo khoá mới' }));
      expect(audit.resets).toEqual(['đổi máy']);
      expect(screen.getByRole('status', { name: 'audit-status' }).textContent).toBe('ok');
      expect(screen.queryByText(LOST_TEXT)).toBeNull();
      // Khoá không mất → open() không mở hộp.
      await user.click(screen.getByRole('button', { name: 'settings-reset' }));
      expect(screen.queryByRole('alertdialog')).toBeNull();
    } finally {
      (def as { component: unknown }).component = original;
    }
  });
});
