// @vitest-environment jsdom
// T-04-35 (F16 R29): dòng báo ở khung khi engine bị ngắt, "Thử lại", đọc lại dữ liệu khi engine chạy lại. Engine giả giả lập
// `window.aidev.engine` (`setConnection`).
import type { EngineConnection } from '@aidev/contracts';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/app/App.tsx';
import { createFakeEngine } from '../../src/dev/fake-engine.ts';
import { engineBanner, readGeneration } from '../../src/engine/connection.tsx';
import { createQueryClient } from '../../src/engine/query-client.ts';
import type { EngineTransport } from '../../src/engine/transport.ts';
import { createI18n } from '../../src/i18n/i18n.ts';
import { installDomStubs, renderShellApp } from './helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const S1 = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D3';
const DOWN: EngineConnection = { state: 'down', generation: 1, cause: 'exited', restarting: true };
const GAVE_UP: EngineConnection = { state: 'down', generation: 4, cause: 'fatal', restarting: false };
const banner = () => document.querySelector('section.shell-banner[aria-label]');

describe('T-04-35 — trạng thái kết nối (thuần)', () => {
  it('AC-16-26: dòng báo theo trạng thái; lần mở đầu của app không phải ngắt', () => {
    expect(engineBanner({ state: 'ready', generation: 1 })).toBeNull();
    expect(engineBanner({ state: 'starting', generation: 1 })).toBeNull();
    expect(engineBanner({ state: 'stopped', generation: 2 })).toBeNull();
    expect(engineBanner(DOWN)).toBe('restarting');
    expect(engineBanner({ state: 'starting', generation: 2 })).toBe('restarting');
    expect(engineBanner(GAVE_UP)).toBe('gave_up');
    expect([readGeneration({ state: 'ready', generation: 3 }), readGeneration({ state: 'starting', generation: 3 })]).toEqual([3, 2]);
    expect([readGeneration({ state: 'starting', generation: 1 }), readGeneration(DOWN)]).toEqual([1, 1]);
  });
});

describe('T-04-35 — dòng báo engine dừng (F16 R29)', () => {
  it('AC-16-26: engine thoát → dòng báo "đang chạy lại"; chạy lại xong → tự mất', async () => {
    const { engine } = await renderShellApp('vi');
    expect(banner()).toBeNull();
    act(() => engine.setConnection(DOWN));
    expect(await screen.findByText('Engine đã dừng — đang chạy lại…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Thử lại' })).toBeNull();
    act(() => engine.setConnection({ state: 'starting', generation: 2 }));
    expect(screen.getByText('Engine đã dừng — đang chạy lại…')).toBeTruthy();
    act(() => engine.setConnection({ state: 'ready', generation: 2 }));
    await waitFor(() => expect(banner()).toBeNull());
  });

  it('AC-16-26: hết lượt tự chạy lại → báo lỗi + "Thử lại" gọi main; JA', async () => {
    const { engine } = await renderShellApp('ja');
    act(() => engine.setConnection(GAVE_UP));
    expect((await screen.findByText('エンジンを再起動できませんでした。')).getAttribute('role')).toBe('alert');
    await userEvent.click(screen.getByRole('button', { name: '再試行' }));
    await waitFor(() => expect(engine.restarts()).toBe(1));
  });

  it.each([
    ['vi', /do bản aidev mới hơn ghi.*Hãy cập nhật aidev.*Dữ liệu không bị thay đổi/],
    ['ja', /新しいバージョンの aidev.*更新して.*データは変更されていません/],
  ] as const)('AC-16-29: dữ liệu do bản app mới hơn ghi → bảo cập nhật app, không có "Thử lại" (%s)', async (lang, text) => {
    const { engine } = await renderShellApp(lang);
    act(() => engine.setConnection({ state: 'down', generation: 1, cause: 'fatal', restarting: false, problem: 'data_too_new' }));
    expect((await screen.findByText(text)).getAttribute('role')).toBe('alert');
    expect(banner()?.querySelector('button')).toBeNull();
  });

  it('bỏ qua giá trị sai dạng và giá trị của lần mở engine cũ', async () => {
    const { engine } = await renderShellApp('vi');
    act(() => engine.setConnection({ state: 'ready', generation: 3 }));
    act(() => engine.setConnection(DOWN));
    act(() => engine.setConnection({ state: 'gone', generation: 4 } as unknown as EngineConnection));
    await act(() => new Promise((r) => setTimeout(r, 10)));
    expect(banner()).toBeNull();
  });

  it('AC-16-26: cửa sổ phụ của session cũng có dòng báo', async () => {
    const engine = createFakeEngine();
    engine.handle('session.get', () => {
      throw { error: { code: 'not_found', message: 'x' } };
    });
    render(<App engine={engine} i18n={createI18n('vi')} queryClient={createQueryClient()} windowMode={{ kind: 'session', sessionId: S1 }} />);
    act(() => engine.setConnection(DOWN));
    expect(await screen.findByText('Engine đã dừng — đang chạy lại…')).toBeTruthy();
  });

  it('không có bridge kết nối (client headless) → không bao giờ có dòng báo', async () => {
    const { engine: _bridge, ...headless } = createFakeEngine();
    render(<App engine={headless as EngineTransport} i18n={createI18n('vi')} queryClient={createQueryClient()} />);
    await screen.findByRole('navigation');
    expect(banner()).toBeNull();
  });
});

describe('T-04-35 — đọc lại khi engine chạy lại (EngineRecovery)', () => {
  it('AC-16-26: lần mở mới ready → đọc lại cache một lần; down / starting / ready lặp cùng lần mở → không đọc thêm', async () => {
    const engine = createFakeEngine();
    const qc = createQueryClient();
    const invalidate = vi.spyOn(qc, 'invalidateQueries');
    render(<App engine={engine} i18n={createI18n('vi')} queryClient={qc} />);
    await screen.findByRole('navigation');
    const base = invalidate.mock.calls.length;
    act(() => engine.setConnection(DOWN));
    act(() => engine.setConnection({ state: 'starting', generation: 2 }));
    expect(invalidate.mock.calls.length).toBe(base);
    act(() => engine.setConnection({ state: 'ready', generation: 2 }));
    await waitFor(() => expect(invalidate.mock.calls.length).toBe(base + 1));
    act(() => engine.setConnection({ state: 'ready', generation: 2 }));
    await act(() => new Promise((r) => setTimeout(r, 10)));
    expect(invalidate.mock.calls.length).toBe(base + 1);
  });
});

describe('T-16-73 — không giữ được dữ liệu cũ (F16 R32)', () => {
  const at = (ms: number): EngineConnection => ({ state: 'ready', generation: 1, oldDataNotKeptAt: ms });
  const text = /không quay lại được bản aidev trước/;
  afterEach(() => localStorage.clear());

  it('AC-16-31: cửa sổ chính có dòng báo; đóng rồi mở lại cửa sổ → không hiện; lần nâng khác → hiện lại', async () => {
    const first = await renderShellApp('vi');
    act(() => first.engine.setConnection(at(5)));
    expect((await screen.findByText(text)).getAttribute('role')).toBe('status');
    await userEvent.click(screen.getByRole('button', { name: 'Đóng thông báo' }));
    expect(screen.queryByText(text)).toBeNull();
    cleanup();

    const again = await renderShellApp('vi');
    act(() => again.engine.setConnection(at(5)));
    await act(() => new Promise((r) => setTimeout(r, 10)));
    expect(screen.queryByText(text)).toBeNull();
    act(() => again.engine.setConnection(at(6)));
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it.each([['vi', /Đang chép dữ liệu cũ/], ['ja', /以前のデータをコピーしています/]] as const)('AC-16-30: đang chép lâu → có dòng báo, không có nút; chạy được thì mất (%s)', async (lang, copying) => {
    const { engine } = await renderShellApp(lang);
    act(() => engine.setConnection({ state: 'starting', generation: 1, copyingOldData: true }));
    const line = await screen.findByText(copying);
    expect([line.getAttribute('role'), line.closest('section')?.querySelector('button')]).toEqual(['status', null]);
    act(() => engine.setConnection({ state: 'ready', generation: 1 }));
    await waitFor(() => expect(screen.queryByText(copying)).toBeNull());
  });

  it('AC-16-31: giao diện tiếng Nhật', async () => {
    const { engine } = await renderShellApp('ja');
    act(() => engine.setConnection(at(5)));
    expect(await screen.findByText(/前のバージョンには戻せません/)).toBeTruthy();
  });
});
