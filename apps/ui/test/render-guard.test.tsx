// @vitest-environment jsdom
// T-12-72: một chỗ lỗi lúc vẽ không làm mất cả giao diện. Lỗi giả nằm trong component thật của từng vùng.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { Dialog } from 'radix-ui';
import { type ComponentType, Suspense, useEffect, useLayoutEffect, useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App.tsx';
import { DialogShell } from '../src/components/DialogFrame.tsx';
import { RenderGuard } from '../src/components/RenderGuard.tsx';
import { Boot, SLOW_MS } from '../src/app/Boot.tsx';
import { preloadable } from '../src/screens/preloadable.tsx';
import { createI18n } from '../src/i18n/i18n.ts';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { useChatDraft } from '../src/screens/sessions/chat/useChatDraft.ts';
import { SessionTabs } from '../src/screens/sessions/view/SessionTabs.tsx';
import { createDraftStore, DraftContext } from '../src/shell/drafts.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

const broken = vi.hoisted(() => new Set<string>());
const breakable = vi.hoisted(() => (name: string) => {
  if (broken.has(name)) throw new Error(`hỏng ở ${name}`);
});
vi.mock('../src/screens/settings/GeneralSettings.tsx', async (load) => {
  const real = await load<{ GeneralSettings: (p: never) => unknown }>();
  return { ...real, GeneralSettings: (p: never) => (breakable('general'), real.GeneralSettings(p)) };
});
vi.mock('../src/shell/status/StatusBar.tsx', () => ({ StatusBar: () => (breakable('status'), 'thanh trạng thái') }));
vi.mock('../src/shell/IconBar.tsx', async (load) => {
  const real = await load<{ IconBar: (p: never) => unknown }>();
  return { ...real, IconBar: (p: never) => (breakable('icons'), real.IconBar(p)) };
});

const PART = 'Phần này gặp lỗi nên không hiện được';
const reportRenderError = vi.fn();
const reportRendered = vi.fn();
const reload = vi.fn();
// React và jsdom in lại lỗi đã bắt ra console.
beforeEach(() => {
  installDomStubs();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('aidev', { window: { reportRenderError, reportRendered, reload } });
});
afterEach(() => {
  cleanup();
  broken.clear();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const areas = () => reportRenderError.mock.calls.map(([r]) => (r as { area: string }).area);

describe('T-12-72 — từng vùng của khung', () => {
  it('khung chính của màn ném lỗi: sidebar của màn vẫn dùng được, mở mục khác thì hết lỗi, "Hiện lại" vẽ lại', async () => {
    broken.add('general');
    const user = userEvent.setup();
    await renderInShell(seededSettings({ lastScreen: 'settings' }).handlers);
    const alert = await screen.findByRole('alert', {}, { timeout: 5000 });
    expect(alert.textContent).toContain(PART);
    expect(alert.closest('main')).not.toBeNull();
    const nav = screen.getByRole('region', { name: /danh mục/i });
    await user.click(within(nav).getByRole('button', { name: /giới hạn/i }));
    await waitFor(() => expect(screen.queryByText(PART)).toBeNull());
    await user.click(within(nav).getByRole('button', { name: /chung/i }));
    await screen.findByText(PART);
    broken.clear();
    await user.click(screen.getByRole('button', { name: 'Hiện lại' }));
    expect(screen.queryByText(PART)).toBeNull();
    expect(new Set(areas())).toEqual(new Set(['main']));
    expect(reportRenderError.mock.calls[0]?.[0]).toMatchObject({ name: 'Error', message: 'hỏng ở general', componentStack: expect.stringContaining('SettingsScreen') as string });
  });

  it('thanh trạng thái ném lỗi: màn và thanh icon còn nguyên', async () => {
    broken.add('status');
    await renderShellApp('vi', { initialScreen: 'settings' });
    expect(within(screen.getByRole('contentinfo')).getByRole('alert').textContent).toContain(PART);
    expect(await screen.findByRole('region', { name: /danh mục/i }, { timeout: 5000 })).toBeTruthy();
    expect(areas()).toContain('statusbar');
  });

  it('khung app ném lỗi: cả cửa sổ đổi thành khung báo lỗi, không trắng; tải lại đi qua main', async () => {
    broken.add('icons');
    // `renderShellApp` chờ thanh icon, thứ không bao giờ hiện ở đây.
    const engine = createFakeEngine();
    render(<App engine={engine} i18n={createI18n('vi')} queryClient={createQueryClient()} windowMode={{ kind: 'main' }} />);
    await screen.findByRole('alert');
    expect(screen.getByRole('alert').textContent).toContain('Cửa sổ này gặp lỗi nên không hiện được');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Tải lại cửa sổ' }));
    expect([reload.mock.calls.length, areas()]).toEqual([1, ['window']]);
    broken.clear();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Hiện lại' }));
    expect(await screen.findByRole('navigation')).toBeTruthy();
  });
});

function Alone({ children, drafts = createDraftStore() }: { children: React.ReactNode; drafts?: ReturnType<typeof createDraftStore> }) {
  return (
    <I18nextProvider i18n={createI18n('vi')}>
      <DraftContext.Provider value={drafts}>{children}</DraftContext.Provider>
    </I18nextProvider>
  );
}

describe('T-12-72 — hộp thoại và lỗi khó', () => {
  it('thân hộp thoại ném lỗi: hộp còn tên và nút Đóng, trang sau hộp còn nguyên', async () => {
    const Boom = (): never => {
      throw new Error('hỏng');
    };
    render(
      <Alone>
        <p>trang sau hộp</p>
        <Dialog.Root defaultOpen>
          <DialogShell title="Session mới"><Boom /></DialogShell>
        </Dialog.Root>
      </Alone>,
    );
    expect(within(screen.getByRole('dialog', { name: 'Session mới' })).getByRole('alert').textContent).toContain(PART);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Đóng' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('trang sau hộp')).toBeTruthy();
    expect(areas()).toEqual(['dialog']);
  });

  it('vòng cập nhật vô hạn cũng chỉ mất một vùng', () => {
    const Loop = () => {
      const [n, set] = useState(0);
      useLayoutEffect(() => void set(n + 1));
      return <p>{n}</p>;
    };
    render(
      <Alone>
        <p>vùng khác</p>
        <RenderGuard area="main"><Loop /></RenderGuard>
      </Alone>,
    );
    expect(screen.getByText('vùng khác')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain(PART);
  });

  it('một tab của session ném lỗi: dải tab còn bấm được, mở tab khác là hết', async () => {
    const Boom = (): never => {
      throw new Error('hỏng');
    };
    const Tabs = () => {
      const [tab, setTab] = useState<'a' | 'b'>('a');
      return <SessionTabs<'a' | 'b'> label="Phần" tabs={[{ key: 'a', label: 'Hội thoại' }, { key: 'b', label: 'Sự kiện' }]} active={tab} onChange={setTab}>{tab === 'a' ? <Boom /> : <p>các sự kiện</p>}</SessionTabs>;
    };
    render(<Alone><Tabs /></Alone>);
    expect(screen.getByRole('alert').textContent).toContain(PART);
    await userEvent.setup().click(screen.getByRole('tab', { name: 'Sự kiện' }));
    expect(screen.getByText('các sự kiện')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('còn bản nháp thì báo trước là tải lại sẽ mất', () => {
    const Boom = (): never => {
      throw new Error('hỏng');
    };
    const drafts = createDraftStore();
    drafts.set('settings/general/x', 1);
    render(<Alone drafts={drafts}><RenderGuard area="main"><Boom /></RenderGuard></Alone>);
    expect(screen.getByRole('alert').textContent).toContain('sẽ mất 1 thay đổi chưa lưu');
    // Sửa tiếp ở màn khác trong lúc khung đang hiện.
    act(() => drafts.set('settings/general/y', 2));
    expect(screen.getByRole('alert').textContent).toContain('sẽ mất 2 thay đổi chưa lưu');
    act(() => drafts.clear(''));
    expect(screen.getByRole('alert').textContent).not.toContain('chưa lưu');
  });

  it('tin đang soạn trong chat cũng được đếm: mỗi chat một, lỗi gửi cũ thì không', () => {
    const Boom = (): never => {
      throw new Error('hỏng');
    };
    const engine = createFakeEngine();
    const Chat = ({ id }: { id: string }) => {
      const text = useChatDraft(id, 'text', '');
      const files = useChatDraft<string[]>(id, 'attachments', []);
      const error = useChatDraft<string | null>(id, 'error', null);
      return <button type="button" onClick={() => (text.set('đang gõ'), files.set(['f']), error.set('lỗi'))} onDoubleClick={() => (text.set(''), files.set([]))}>{id}</button>;
    };
    render(<Alone><EngineProvider transport={engine}><Chat id="s1" /><Chat id="s2" /><RenderGuard area="sidebar"><Boom /></RenderGuard></EngineProvider></Alone>);
    const said = () => /sẽ mất (\d+) thay đổi/.exec(screen.getByRole('alert').textContent ?? '')?.[1];
    expect(said()).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 's1' }));
    expect(said()).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: 's2' }));
    expect(said()).toBe('2');
    for (const id of ['s1', 's2']) fireEvent.doubleClick(screen.getByRole('button', { name: id }));
    expect(said()).toBeUndefined();
  });
});

describe('T-12-72 — effect và phần nạp lười', () => {
  it('hàm dọn dẹp của effect ném lỗi (effect trả về thứ không phải hàm) cũng chỉ mất một vùng', async () => {
    const Bad = () => {
      const [n, set] = useState(0);
      useEffect((() => Promise.resolve()) as unknown as () => void, [n]);
      return <button type="button" onClick={() => set(n + 1)}>xuống</button>;
    };
    render(<Alone><p>vùng khác</p><RenderGuard area="main"><Bad /></RenderGuard></Alone>);
    await userEvent.setup().click(screen.getByRole('button', { name: 'xuống' }));
    expect(screen.getByRole('alert').textContent).toContain(PART);
    expect(screen.getByText('vùng khác')).toBeTruthy();
  });

  it('tải mã trang lỗi: báo lỗi chứ không trắng; "Hiện lại" tải lại, còn lỗi thì báo tiếp', async () => {
    const load = vi.fn<() => Promise<{ default: ComponentType }>>();
    load.mockRejectedValueOnce(new Error('mất file')).mockRejectedValueOnce(new Error('mất file')).mockResolvedValue({ default: () => <p>trang đã tải</p> });
    const { component: Page } = preloadable(load);
    render(<Alone><RenderGuard area="screen"><Suspense fallback="đang tải"><Page /></Suspense></RenderGuard></Alone>);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Hiện lại' }));
    await user.click(await screen.findByRole('button', { name: 'Hiện lại' }));
    expect(await screen.findByText('trang đã tải')).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(3);
  });
});

describe('T-12-72 — khung chờ lúc mở app', () => {
  afterEach(() => void vi.useRealTimers());

  it('hiện ngay; engine lâu trả lời thì nói rõ và có nút; trả lời muộn thì app vẫn mở', async () => {
    vi.useFakeTimers();
    let answer = (_: string): void => undefined;
    const ready = new Promise<string>((done) => (answer = done));
    render(<Alone><Boot ready={ready}>{(v) => <p>{v}</p>}</Boot></Alone>);
    expect(screen.getByRole('status').textContent).toBe('Đang mở aidev…');
    expect(screen.queryByRole('button')).toBeNull();
    act(() => void vi.advanceTimersByTime(SLOW_MS));
    expect(screen.getByRole('status').textContent).toContain('Engine chưa trả lời');
    fireEvent.click(screen.getByRole('button', { name: 'Tải lại cửa sổ' }));
    expect(reload).toHaveBeenCalledTimes(1);
    await act(async () => answer('app đã mở'));
    expect(screen.getByText('app đã mở')).toBeTruthy();
  });

  it('AC-16-30: engine lâu vì đang chép dữ liệu cũ → khung chờ nói đúng việc đó, không mời tải lại; chạy được thì app mở', async () => {
    const engine = createFakeEngine();
    let answer = (_: string): void => undefined;
    const ready = new Promise<string>((done) => (answer = done));
    render(<Alone><Boot ready={ready} bridge={engine.engine}>{(v) => <p>{v}</p>}</Boot></Alone>);
    expect(screen.getByRole('status').textContent).toBe('Đang mở aidev…');
    vi.useFakeTimers();
    act(() => engine.setConnection({ state: 'starting', generation: 1, copyingOldData: true }));
    act(() => void vi.advanceTimersByTime(SLOW_MS));
    expect(screen.getByRole('status').textContent).toMatch(/^Đang chép dữ liệu cũ trước khi cập nhật/);
    expect(screen.queryByRole('button')).toBeNull();
    act(() => engine.setConnection({ state: 'ready', generation: 1 }));
    await act(async () => answer('app đã mở'));
    expect(screen.getByText('app đã mở')).toBeTruthy();
  });

  it('T-16-71: màn hình thật hiện thì báo đã vẽ xong một lần; khung chờ và màn lỗi thì không', async () => {
    let answer = (_v: string) => {};
    const view = render(<Alone><Boot ready={new Promise<string>((r) => (answer = r))}>{(v) => <p>{v}</p>}</Boot></Alone>);
    await new Promise((r) => setTimeout(r, 50));
    expect(reportRendered).not.toHaveBeenCalled();
    await act(async () => answer('app đã mở'));
    await vi.waitFor(() => expect(reportRendered).toHaveBeenCalledTimes(1));
    view.unmount();
    render(<Alone><Boot ready={Promise.reject(new Error('hỏng'))}>{() => <p>app</p>}</Boot></Alone>);
    await screen.findByRole('alert');
    await new Promise((r) => setTimeout(r, 50));
    expect(reportRendered).toHaveBeenCalledTimes(1);
  });

  it('không nối được engine: báo lỗi và ghi log', async () => {
    const ready = Promise.reject(new Error('không có bridge'));
    render(<Alone><Boot ready={ready}>{() => <p>app</p>}</Boot></Alone>);
    expect((await screen.findByRole('alert')).textContent).toBe('Không kết nối được với engine.');
    expect(areas()).toEqual(['window']);
  });
});
