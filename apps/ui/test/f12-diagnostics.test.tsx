// @vitest-environment jsdom
// T-12-09: Settings › Bảo mật › "Xuất gói chẩn đoán" (F12 R12) trên engine giả, gắn trong khung thật.
import { cleanup, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatBytes } from '../src/screens/settings/DiagnosticsSection.tsx';
import { createFakeAgents } from '../src/screens/settings/fake-agents.ts';
import { createFakeDiagnostics } from '../src/screens/settings/fake-diagnostics.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

type BridgeHolder = { aidev?: unknown };

afterEach(() => {
  cleanup();
  delete (window as BridgeHolder).aidev;
});

async function setup(pickFolder?: () => Promise<string | null>) {
  if (pickFolder) (window as BridgeHolder).aidev = { dialog: { pickFolder } };
  const diag = createFakeDiagnostics(() => Date.UTC(2026, 11, 10, 8, 30));
  const settings = seededSettings({ lastScreen: 'settings', settings: { category: 'security' } });
  const env = await renderInShell({ ...settings.handlers, ...createFakeAgents().handlers, ...diag.handlers });
  const section = await screen.findByRole('region', { name: 'Gói chẩn đoán' });
  return { ...env, diag, section, user: userEvent.setup() };
}

describe('Settings › Bảo mật › Xuất gói chẩn đoán (T-12-09)', () => {
  it('F12 R12: chọn thư mục qua bridge → diagnostics.export (mặc định không kèm transcript) → hiện đường dẫn + dung lượng', async () => {
    const pick = vi.fn<() => Promise<string | null>>().mockResolvedValue('D:\\diag out');
    const { section, user, diag } = await setup(pick);
    expect(within(section).getByRole('checkbox', { name: 'Kèm transcript' })).toHaveProperty('checked', false);
    await user.click(within(section).getByRole('button', { name: 'Xuất gói chẩn đoán' }));
    const status = await within(section).findByRole('status');
    expect(status.textContent).toContain('Đã xuất (180 kB):');
    expect(within(status).getByText('D:\\diag out\\aidev-diagnostics-2026-12-10T08-30-00-000Z.zip')).toBeTruthy();
    expect(diag.exports).toEqual([{ targetDir: 'D:\\diag out', includeTranscripts: false }]);
  });

  it('F12 R12: huỷ hộp thoại chọn thư mục → không gọi diagnostics.export', async () => {
    const pick = vi.fn<() => Promise<string | null>>().mockResolvedValue(null);
    const { section, user, engine } = await setup(pick);
    await user.click(within(section).getByRole('button', { name: 'Xuất gói chẩn đoán' }));
    expect(pick).toHaveBeenCalledOnce();
    expect(engine.calls.some((c) => c.name === 'diagnostics.export')).toBe(false);
  });

  it('F12 R12: "Kèm transcript" phải qua hộp xác nhận — huỷ thì vẫn tắt; đồng ý thì xuất với includeTranscripts: true', async () => {
    const pick = vi.fn<() => Promise<string | null>>().mockResolvedValue('D:\\out');
    const { section, user, diag } = await setup(pick);
    const box = within(section).getByRole('checkbox', { name: 'Kèm transcript' });
    await user.click(box);
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Huỷ' }));
    expect(box).toHaveProperty('checked', false);
    await user.click(box);
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Kèm transcript' }));
    expect(box).toHaveProperty('checked', true);
    await user.click(within(section).getByRole('button', { name: 'Xuất gói chẩn đoán' }));
    expect((await within(section).findByRole('status')).textContent).toContain('2,5 MB');
    expect(diag.exports).toEqual([{ targetDir: 'D:\\out', includeTranscripts: true }]);
  });

  it('AC-12-39 (UI): thư mục đích không ghi được → invalid_input → báo lỗi rõ, không hiện kết quả', async () => {
    const pick = vi.fn<() => Promise<string | null>>().mockResolvedValue('C:\\readonly');
    const { section, user } = await setup(pick);
    await user.click(within(section).getByRole('button', { name: 'Xuất gói chẩn đoán' }));
    expect((await within(section).findByRole('alert')).textContent).toBe('Không ghi được vào thư mục đã chọn. Chọn thư mục khác.');
    expect(within(section).queryByRole('status')).toBeNull();
  });

  it('F12 R12: không có bridge desktop → ô nhập thư mục; NFR-10 dung lượng theo ngôn ngữ', async () => {
    const { section, user, diag } = await setup();
    const button = within(section).getByRole('button', { name: 'Xuất gói chẩn đoán' });
    expect(button).toHaveProperty('disabled', true);
    await user.type(within(section).getByRole('textbox', { name: 'Thư mục lưu' }), 'D:/tmp');
    await user.click(button);
    expect(await within(section).findByText('D:/tmp/aidev-diagnostics-2026-12-10T08-30-00-000Z.zip')).toBeTruthy();
    expect(diag.exports).toHaveLength(1);
    expect(formatBytes(512 * 1024, 'en-US')).toBe('512 kB');
    expect(formatBytes(3 * 1024 * 1024, 'ja-JP')).toBe('3 MB');
  });
});
