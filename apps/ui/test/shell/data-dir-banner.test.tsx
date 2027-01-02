// @vitest-environment jsdom
// T-13-31 (F16 R33, AC-16-35): cửa sổ chính báo thư mục dữ liệu mà app không đặt được quyền riêng.
import { act, cleanup, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installDomStubs, renderShellApp } from './helpers.tsx';

beforeAll(installDomStubs);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const DIR = '/mnt/o-chung/aidev';
const stub = (ask: () => Promise<string | null>): void => {
  vi.stubGlobal('aidev', { window: { dataDirNotPrivate: ask } });
};

describe('T-13-31: dòng báo quyền của thư mục dữ liệu', () => {
  it.each([['vi', 'Đóng thông báo'], ['ja', '通知を閉じる']] as const)('AC-16-35: không đặt được quyền → có dòng báo nêu thư mục, đóng được (%s)', async (locale, close) => {
    stub(async () => DIR);
    await renderShellApp(locale);
    const line = await screen.findByText((text) => text.includes(DIR));
    expect(line.getAttribute('role')).toBe('status');
    await userEvent.click(screen.getByRole('button', { name: close }));
    expect(screen.queryByText((text) => text.includes(DIR))).toBeNull();
  });

  it.each([['đã riêng', async () => null], ['không hỏi được', () => Promise.reject(new Error('x'))]])('%s → không có dòng báo', async (_name, ask) => {
    stub(ask);
    await renderShellApp('vi');
    await act(() => new Promise((r) => setTimeout(r, 10)));
    expect(document.querySelector('section.shell-banner')).toBeNull();
  });
});
