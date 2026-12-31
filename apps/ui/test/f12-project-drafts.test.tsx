// @vitest-environment jsdom
// T-12-52 phần Projects (F12 R25): bản nháp của các nhóm có nút "Lưu" còn nguyên khi đổi tab, đổi project, qua màn khác; dấu
// "chưa lưu" ở tab; gỡ project còn bản nháp thì hộp xác nhận nói rõ.
import { ApiFailure, apiError, type ApiErrorCode, type ApiOutput, type ProjectMemorySettings } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { createFakeProjectConfig } from '../src/screens/projects/fake-config.ts';
import { createFakeMemoryConfig } from '../src/screens/projects/fake-memory-config.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, defaultFakeProjects } from '../src/screens/projects/fake.ts';
import type { ProjectTab } from '../src/screens/projects/model.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';
import { setWindowWidth } from './shell/helpers.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const { webShop: WEB } = FAKE_PROJECT_IDS;
const TOTALS = { injectTokensEst: 0, readTokensEst: 0, consolidateTokens: 0, decisionCalls: 0, decisionTokens: 0 };

async function setup(tab: ProjectTab, wrap: (h: FakeHandlers) => FakeHandlers = () => ({}), lng: 'vi' | 'ja' = 'vi', memorySettings: ProjectMemorySettings = {}, windowMode?: Parameters<typeof renderInShell>[2]) {
  const store = createFakeProjects(defaultFakeProjects());
  const web = store.list().find((p) => p.id === WEB);
  if (web) web.settings.memory = memorySettings;
  const settings = seededSettings({ lastScreen: 'projects', projects: { projectId: WEB, tab } }, lng);
  const usage = (): ApiOutput<'memory.usage'> => ({ totals: TOTALS, items: [], nextCursor: null });
  const base: FakeHandlers = { ...store.handlers, ...settings.handlers, ...createFakeProjectConfig({}).handlers, ...createFakeMemoryConfig(store.list, {}).handlers, 'memory.usage': usage };
  const { engine } = await renderInShell({ ...base, ...wrap(base) }, lng, windowMode);
  const user = userEvent.setup();
  return {
    store,
    user,
    updates: () => engine.calls.filter((c) => c.name === 'project.update').map((c) => c.input),
    replace: async (el: HTMLElement, text: string) => {
      await user.clear(el);
      if (text) await user.type(el, text);
    },
    openTab: async (name: string) => user.click(await screen.findByRole('tab', { name })),
    openProject: async (name: RegExp) => user.click(await screen.findByRole('button', { name })),
    openScreen: async (name: RegExp) => user.click(within(screen.getByRole('navigation')).getByRole('button', { name })),
  };
}

const box = (name: string) => screen.findByRole('textbox', { name });
const memory = async (name: string) => within(await screen.findByRole('group', { name }));
const saveIn = (el: HTMLElement) => within(el.closest('form') as HTMLElement).getByRole('button', { name: /^Lưu/ });

describe('Projects: giữ bản nháp (T-12-52, F12 R25)', () => {
  it('AC-12-43: sửa tab Memory, qua Checks rồi màn Audit và quay lại → không hỏi, tab có dấu "chưa lưu", nội dung còn nguyên', async () => {
    const env = await setup('memory');
    await env.user.selectOptions((await memory('Mức')).getByRole('combobox'), 'lean');
    await env.user.selectOptions((await memory('Chiến lược')).getByRole('combobox'), 'navigate@1');
    await env.replace((await memory('Holdout')).getByRole('textbox'), '7');
    await env.openTab('Checks');
    expect(screen.getByRole('tab', { name: 'Memory chưa lưu' })).toBeTruthy();
    await env.openScreen(/^Audit/);
    await env.openScreen(/^Projects/);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await env.openTab('Memory chưa lưu');
    expect((await memory('Mức')).getByRole('combobox')).toHaveProperty('value', 'lean');
    expect((await memory('Chiến lược')).getByRole('combobox')).toHaveProperty('value', 'navigate@1');
    expect((await memory('Holdout')).getByRole('textbox')).toHaveProperty('value', '7');
    expect(env.updates()).toEqual([]);
  });

  it('F12 R25: Memory — lưu xong hoặc bỏ ghi đè thì ô đó hết bản nháp, ô khác còn; chọn lại shadow như cũ thì hết dấu', async () => {
    const env = await setup('memory', undefined, 'vi', { retrieval: { active: 'policy@1', shadow: ['navigate@1', 'thu@1'] } });
    const level = async () => (await memory('Mức')).getByRole('combobox');
    await env.user.selectOptions(await level(), 'lean');
    await env.user.click(saveIn(await level()));
    expect(await screen.findByRole('tab', { name: 'Memory' })).toBeTruthy();
    expect(env.store.list().find((p) => p.id === WEB)?.settings.memory.level).toBe('lean');

    await env.replace((await memory('Holdout')).getByRole('textbox'), '7');
    await env.user.selectOptions(await level(), 'deep');
    await env.user.click((await memory('Mức')).getByRole('button', { name: /^Bỏ ghi đè/ }));
    await waitFor(async () => expect(await level()).toHaveProperty('value', 'standard'));
    expect(screen.getByRole('tab', { name: 'Memory chưa lưu' })).toBeTruthy();
    await env.replace((await memory('Holdout')).getByRole('textbox'), '0');
    expect(screen.getByRole('tab', { name: 'Memory' })).toBeTruthy();

    // Hai shadow đã lưu: bỏ cái đầu rồi chọn lại thì về đúng thứ tự cũ.
    const first = (await memory('Chiến lược')).getByRole('checkbox', { name: 'navigate@1', checked: true });
    await env.user.click(first);
    expect(screen.getByRole('tab', { name: 'Memory chưa lưu' })).toBeTruthy();
    await env.user.click(first);
    expect(screen.getByRole('tab', { name: 'Memory' })).toBeTruthy();

    await env.replace((await memory('Holdout')).getByRole('textbox'), '7');
    await env.user.click(screen.getByRole('button', { name: 'Bỏ mọi ghi đè memory trên máy' }));
    expect(await screen.findByRole('tab', { name: 'Memory' })).toBeTruthy();
    expect((await memory('Holdout')).getByRole('textbox')).toHaveProperty('value', '0');
  });

  it('F12 R25: tên, namespace, sparse còn qua đổi tab và đổi project; project khác không thấy; lưu xong thì hết dấu; tên và namespace lưu chung một nút', async () => {
    const env = await setup('overview');
    await env.replace(await box('Tên hiển thị'), 'shop moi');
    await env.replace(await box('Namespace của branch'), 'lan');
    await env.openTab('Repo lớn');
    const sparse = () => box('Thư mục sparse');
    await env.replace(await sparse(), 'apps/web ');
    await env.openProject(/^api/);
    expect(await screen.findByRole('tab', { name: 'Tổng quan' })).toBeTruthy();
    await env.openTab('Repo lớn');
    expect(await sparse()).toHaveProperty('value', '');
    await env.openProject(/^web-shop/);
    await env.openTab('Repo lớn chưa lưu');
    expect(await sparse()).toHaveProperty('value', 'apps/web ');
    await env.user.click(saveIn(await sparse()));
    expect(await screen.findByRole('tab', { name: 'Repo lớn' })).toBeTruthy();
    expect(await sparse()).toHaveProperty('value', 'apps/web');
    await env.openTab('Tổng quan chưa lưu');
    expect(await box('Namespace của branch')).toHaveProperty('value', 'lan');
    expect(screen.getByText('2 thay đổi chưa lưu')).toBeTruthy();
    await env.user.click(saveIn(await box('Tên hiển thị')));
    expect(env.updates().at(-1)).toMatchObject({ name: 'shop moi', settings: { namespace: 'lan' } });
    expect(await screen.findByRole('tab', { name: 'Tổng quan' })).toBeTruthy();
    expect(await box('Tên hiển thị')).toHaveProperty('value', 'shop moi');
  });

  it('F12 R25: rời tab lúc đang lưu → lưu xong thì bỏ bản nháp, lưu lỗi thì còn', async () => {
    let answer: (ok: boolean) => void = () => undefined;
    const env = await setup('overview', (h) => ({
      'project.update': async (input) => {
        if (!(await new Promise<boolean>((r) => (answer = r)))) throw new Error('hỏng');
        const update = h['project.update'];
        if (!update) throw new Error('engine giả thiếu project.update');
        return update(input);
      },
    }));
    for (const label of ['Tên hiển thị', 'Namespace của branch']) {
      for (const [ok, tab] of [[false, 'Tổng quan chưa lưu'], [true, 'Tổng quan']] as const) {
        await env.replace(await box(label), 'moi');
        await env.user.click(saveIn(await box(label)));
        await env.openTab('Repo lớn');
        await act(async () => answer(ok));
        await env.openTab(tab);
        expect(await box(label)).toHaveProperty('value', 'moi');
      }
    }
    await env.openTab('Memory');
    for (const name of ['Mức', 'Chiến lược', 'Holdout']) {
      const group = await memory(name);
      if (name === 'Holdout') await env.replace(group.getByRole('textbox'), '7');
      else await env.user.selectOptions(group.getByRole('combobox'), name === 'Mức' ? 'lean' : 'navigate@1');
      await env.user.click(saveIn(screen.getByRole('group', { name })));
      await env.openTab('Repo lớn');
      await act(async () => answer(true));
      await env.openTab('Memory');
    }
  });

  it('F12 R25: chỉ sửa tên thì Lưu không ghi đè branch base vừa đổi ở nơi khác', async () => {
    const env = await setup('overview');
    await env.replace(await box('Tên hiển thị'), 'shop moi');
    await env.openTab('Repo lớn');
    const web = env.store.list().find((p) => p.id === WEB);
    if (!web) throw new Error('thiếu project');
    web.baseBranch = 'develop';
    await env.replace(await box('Thư mục sparse'), 'apps');
    await env.user.click(saveIn(await box('Thư mục sparse')));
    await env.openTab('Tổng quan chưa lưu');
    await waitFor(async () => expect(await box('Branch base mặc định')).toHaveProperty('value', 'develop'));
    await env.user.click(saveIn(await box('Tên hiển thị')));
    expect(env.updates().at(-1)).toEqual({ projectId: WEB, name: 'shop moi', baseBranch: 'develop' });
  });

  it('F12 R25: "Hoàn tác" bỏ mọi sửa trong thẻ Cài đặt; chưa sửa thì "Lưu" tắt; sửa tiếp thì câu "Đã lưu" mất', async () => {
    const env = await setup('overview');
    const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
    const original = (await box('Branch base mặc định') as HTMLInputElement).value;
    expect([button('Lưu').disabled, button('Hoàn tác').disabled]).toEqual([true, true]);
    await env.replace(await box('Branch base mặc định'), 'develop');
    await env.replace(await box('Namespace của branch'), 'KHÔNG HỢP LỆ');
    await env.user.click(button('Lưu'));
    expect(screen.getByRole('alert')).toBeTruthy();
    await env.user.click(button('Hoàn tác'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(await box('Branch base mặc định')).toHaveProperty('value', original);
    expect(await box('Namespace của branch')).toHaveProperty('value', '');
    expect(screen.getByText('Chưa có thay đổi')).toBeTruthy();
    expect(env.updates()).toEqual([]);
    // Lỗi namespace chỉ hiện sau khi bấm "Lưu", kể cả sau một lần hoàn tác.
    await env.replace(await box('Namespace của branch'), 'SAI');
    expect(screen.queryByRole('alert')).toBeNull();
    await env.user.click(button('Hoàn tác'));
    await env.replace(await box('Tên hiển thị'), 'shop moi');
    await env.user.click(button('Lưu'));
    expect(await screen.findByText('Đã lưu — áp dụng cho session mới.')).toBeTruthy();
    await env.user.type(await box('Tên hiển thị'), '2');
    expect(screen.queryByText('Đã lưu — áp dụng cho session mới.')).toBeNull();
    expect(screen.getByText('1 thay đổi chưa lưu')).toBeTruthy();
  });

  it('F12 R25: gõ thêm trong lúc đang lưu → lưu xong vẫn báo còn thay đổi, không báo "Đã lưu"', async () => {
    let answer: () => void = () => undefined;
    const env = await setup('overview', (h) => ({
      'project.update': async (input) => {
        await new Promise<void>((r) => (answer = r));
        const update = h['project.update'];
        if (!update) throw new Error('engine giả thiếu project.update');
        return update(input);
      },
    }));
    await env.replace(await box('Tên hiển thị'), 'shop moi');
    await env.user.click(saveIn(await box('Tên hiển thị')));
    await env.user.type(await box('Tên hiển thị'), '2');
    await act(async () => answer());
    await waitFor(() => expect(env.store.list().find((p) => p.id === WEB)?.name).toBe('shop moi'));
    await waitFor(() => expect(saveIn(screen.getByRole('textbox', { name: 'Tên hiển thị' }))).toHaveProperty('disabled', false));
    expect(screen.getByText('1 thay đổi chưa lưu')).toBeTruthy();
    expect(await box('Tên hiển thị')).toHaveProperty('value', 'shop moi2');
  });

  it('F12 R23, F16 R15: cửa sổ dưới 1 100 px → danh mục thành ô chọn "Mục", tab có bản nháp hiện "chưa lưu" cạnh ô chọn; nội dung đang sửa còn nguyên', async () => {
    const env = await setup('overview');
    await env.replace(await box('Tên hiển thị'), 'shop moi');
    const list = screen.getByRole('tablist', { name: 'Chi tiết project' });
    expect(list.getAttribute('aria-orientation')).toBe('vertical');
    expect(within(list).getAllByRole('tab').map((x) => x.textContent)).toEqual(['Tổng quan chưa lưu', 'Checks', 'Workflows', 'Memory', 'Agent', 'Bảo mật', 'Ràng buộc nhóm', 'Repo lớn']);
    const input = await box('Tên hiển thị');
    act(() => setWindowWidth(1099));
    const select = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Mục' });
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(await box('Tên hiển thị')).toBe(input);
    expect([select.value, [...select.options].map((o) => o.textContent)]).toEqual(['overview', ['Tổng quan', 'Checks', 'Workflows', 'Memory', 'Agent', 'Bảo mật', 'Ràng buộc nhóm', 'Repo lớn']]);
    await env.user.selectOptions(select, 'Repo lớn');
    expect(await screen.findByRole('region', { name: 'Repo lớn' })).toBeTruthy();
    expect([...(select.parentElement?.querySelectorAll(':scope > span') ?? [])].map((x) => x.textContent)).toEqual(['Tổng quan chưa lưu']);
    act(() => setWindowWidth(1100));
    expect((await screen.findByRole('tab', { name: 'Repo lớn' })).getAttribute('aria-selected')).toBe('true');
  });

  it('F12 R25: qua project khác lúc đang gỡ → gỡ xong bản nháp mất, không bị kéo khỏi chỗ đang xem', async () => {
    let answer: () => void = () => undefined;
    const env = await setup('overview', (h) => ({
      'project.remove': async (input) => {
        await new Promise<void>((r) => (answer = r));
        const remove = h['project.remove'];
        if (!remove) throw new Error('engine giả thiếu project.remove');
        return remove(input);
      },
    }));
    await env.replace(await box('Tên hiển thị'), 'shop moi');
    await env.user.click(screen.getByRole('button', { name: 'Gỡ khỏi app' }));
    await env.user.click(screen.getByRole('button', { name: 'Gỡ' }));
    await env.openProject(/^api/);
    await env.openTab('Repo lớn');
    await act(async () => answer());
    await waitFor(() => expect(env.store.list()).toHaveLength(1));
    expect(screen.getByRole('tab', { name: 'Repo lớn' }).getAttribute('aria-selected')).toBe('true');
  });

  it.each([
    ['vi', 'Gỡ khỏi app', 'Có thay đổi chưa lưu sẽ mất.'],
    ['ja', 'アプリから外す', '未保存の変更は失われます。'],
  ] as const)('F12 R25: gỡ project còn bản nháp → hộp xác nhận báo sẽ mất; không có bản nháp thì không báo (%s)', async (lng, remove, warning) => {
    const env = await setup('overview', undefined, lng);
    await env.user.click(await screen.findByRole('button', { name: remove }));
    const dialog = screen.getByRole('group', { name: remove });
    const web = env.store.list().find((p) => p.id === WEB);
    expect(within(dialog).queryByText(warning)).toBeNull();
    const [name] = screen.getAllByRole('textbox');
    if (!name) throw new Error('không có ô tên');
    await env.user.type(name, ' 2');
    expect(within(dialog).getByText(warning)).toBeTruthy();
    if (lng === 'ja') return;
    await env.user.click(within(dialog).getByRole('button', { name: 'Gỡ' }));
    await waitFor(() => expect(env.store.list().map((p) => p.name)).toEqual(['api']));
    // Thêm lại đúng project đó: không còn bản nháp cũ.
    if (!web) throw new Error('thiếu project');
    env.store.list().push(web);
    await env.replace(await box('Tên hiển thị'), 'api 2');
    await env.user.click(saveIn(await box('Tên hiển thị')));
    await env.openProject(/^web-shop/);
    expect(await screen.findByRole('tab', { name: 'Tổng quan' })).toBeTruthy();
    expect(await box('Tên hiển thị')).toHaveProperty('value', 'web-shop');
  });

  it.each([
    ['vi', 'Gỡ khỏi app', 'Huỷ', /^Cửa sổ riêng của project này còn thay đổi chưa lưu/],
    ['ja', 'アプリから外す', 'キャンセル', /^このプロジェクトの別ウィンドウに未保存の変更があります/],
  ] as const)('F12 R25, T-16-48: cửa sổ riêng của project còn bản nháp → hộp gỡ báo; đọc lại khi quay về cửa sổ này (%s)', async (lng, remove, cancel, warning) => {
    let count = 0;
    const projectDrafts = vi.fn(async (_id: string) => count);
    vi.stubGlobal('aidev', { window: { projectDrafts } });
    const env = await setup('overview', undefined, lng);
    await env.user.click(await screen.findByRole('button', { name: remove }));
    await waitFor(() => expect(projectDrafts.mock.calls).toEqual([[WEB]]));
    expect(screen.queryByText(warning)).toBeNull();
    count = 1;
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(await screen.findByText(warning)).toBeTruthy();
    count = 0;
    act(() => void window.dispatchEvent(new Event('focus')));
    await waitFor(() => expect(screen.queryByText(warning)).toBeNull());
    await env.user.click(screen.getByRole('button', { name: cancel }));
    window.dispatchEvent(new Event('focus'));
    expect(projectDrafts).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['vi', 'Gỡ khỏi app', 'Cửa sổ chính còn thay đổi chưa lưu của project này. Gỡ thì thay đổi đó sẽ mất.'],
    ['ja', 'アプリから外す', 'メインウィンドウに、このプロジェクトの未保存の変更があります。外すとその変更は失われます。'],
  ] as const)('F12 R25, T-12-57: gỡ từ cửa sổ riêng, cửa sổ chính còn bản nháp → hộp gỡ báo đúng cửa sổ; hết bản nháp thì thôi (%s)', async (lng, remove, warning) => {
    let count = 1;
    const projectDrafts = vi.fn(async (_id: string) => count);
    vi.stubGlobal('aidev', { window: { projectDrafts } });
    const env = await setup('overview', undefined, lng, {}, { kind: 'project', projectId: WEB });
    await env.openScreen(/^(Projects|プロジェクト)/);
    await env.user.click(await screen.findByRole('button', { name: remove }));
    expect(await screen.findByText(warning)).toBeTruthy();
    expect(projectDrafts.mock.calls).toEqual([[WEB]]);
    count = 0;
    act(() => void window.dispatchEvent(new Event('focus')));
    await waitFor(() => expect(screen.queryByText(warning)).toBeNull());
  });

  it.each([
    ['đã gỡ → bỏ bản nháp, main thôi đếm nên thoát app không hỏi', { gone: true, fails: false }, [0, {}]],
    ['đọc danh sách lỗi → giữ', { gone: true, fails: true }, [1, { [WEB]: 1 }]],
    ['project khác đổi, project này còn → giữ', { gone: false, fails: false }, [1, { [WEB]: 1 }]],
  ] as const)('F12 R25, T-12-57: cửa sổ khác đổi project, bản nháp ở cửa sổ này: %s', async (_name, { gone, fails }, last) => {
    const reportDrafts = vi.fn();
    const changed: ((what: 'projects') => void)[] = [];
    vi.stubGlobal('aidev', { window: { reportDrafts, onChanged: (cb: (what: 'projects') => void) => (changed.push(cb), () => undefined) } });
    let failing = false;
    const lists = vi.fn();
    const env = await setup('overview', (h) => ({
      'projects.list': async (input) => {
        lists();
        const list = h['projects.list'];
        if (failing || !list) throw new ApiFailure(apiError('internal', 'x'));
        return list(input);
      },
    }));
    await env.replace(await box('Tên hiển thị'), 'shop moi');
    expect(reportDrafts).toHaveBeenLastCalledWith(1, { [WEB]: 1 });
    const store = env.store.list();
    if (gone) store.splice(store.findIndex((p) => p.id === WEB), 1);
    failing = fails;
    lists.mockClear();
    await act(async () => changed.forEach((cb) => cb('projects')));
    await waitFor(() => expect(lists).toHaveBeenCalled());
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    expect(reportDrafts.mock.lastCall).toEqual(last);
  });

  /** `project.remove` từ chối với `code` tới khi `code` là null. */
  const refusing = (state: { code: ApiErrorCode | null }) => (h: FakeHandlers): FakeHandlers => ({
    'project.remove': (input) => {
      if (state.code) throw new ApiFailure(apiError(state.code, 'x', state.code === 'audit_unavailable' ? { reason: 'no_safe_storage' } : undefined));
      const remove = h['project.remove'];
      if (!remove) throw new Error('engine giả thiếu project.remove');
      return remove(input);
    },
  });

  it('T-12-58: engine từ chối gỡ → lý do hiện trong hộp, hộp vẫn mở, bản nháp còn; huỷ rồi mở lại thì hết lỗi cũ; thử lại được', async () => {
    const state: { code: ApiErrorCode | null } = { code: 'conflict' };
    const env = await setup('overview', refusing(state));
    await env.replace(await box('Tên hiển thị'), 'shop moi');
    const open = async () => {
      await env.user.click(screen.getByRole('button', { name: 'Gỡ khỏi app' }));
      return within(screen.getByRole('group', { name: 'Gỡ khỏi app' }));
    };
    let dialog = await open();
    expect(dialog.queryByRole('alert')).toBeNull();
    await env.user.click(dialog.getByRole('button', { name: 'Gỡ' }));
    expect((await dialog.findByRole('alert')).textContent).toBe('Chưa gỡ được project (mã conflict). Bạn có thể thử lại hoặc huỷ.');
    expect(env.store.list()).toHaveLength(2);
    expect(await box('Tên hiển thị')).toHaveProperty('value', 'shop moi');
    await env.user.click(dialog.getByRole('button', { name: 'Huỷ' }));
    dialog = await open();
    expect(dialog.queryByRole('alert')).toBeNull();
    await env.user.click(dialog.getByRole('button', { name: 'Gỡ' }));
    await dialog.findByRole('alert');
    state.code = null;
    await env.user.click(dialog.getByRole('button', { name: 'Gỡ' }));
    await waitFor(() => expect(env.store.list().map((x) => x.name)).toEqual(['api']));
    expect(screen.queryByRole('group', { name: 'Gỡ khỏi app' })).toBeNull();
  });

  it.each([
    ['vi', 'not_found', 'Gỡ khỏi app', 'Gỡ', /^Project này đã được gỡ khỏi app từ trước/],
    ['ja', 'not_found', 'アプリから外す', '外す', /すでにアプリから外されています/],
    ['ja', 'conflict', 'アプリから外す', '外す', /外せませんでした（コード conflict）/],
  ] as const)('T-12-58: câu nêu đúng lý do bị từ chối (%s, %s)', async (lng, code, action, yes, reason) => {
    const env = await setup('overview', refusing({ code }), lng);
    await env.user.click(await screen.findByRole('button', { name: action }));
    const dialog = within(screen.getByRole('group', { name: action }));
    await env.user.click(dialog.getByRole('button', { name: yes }));
    const alert = await dialog.findByRole('alert');
    expect(alert.textContent).toMatch(reason);
    // Project không còn: hết việc để "Gỡ", focus về nút còn lại (T-12-57).
    expect(dialog.queryByRole('button', { name: yes }) === null).toBe(code === 'not_found');
    if (code === 'not_found') expect(document.activeElement).toBe(dialog.getByRole('button'));
  });

  it.each([
    ['vi', 'Gỡ khỏi app', 'Gỡ', 'Chưa gỡ được project vì app không dùng được khoá audit. Xem Settings › Bảo mật.'],
    ['ja', 'アプリから外す', '外す', '監査キーを使用できないため、プロジェクトを外せませんでした。設定 › セキュリティを確認してください。'],
  ] as const)('T-12-57: không dùng được khoá audit, gỡ từ cửa sổ riêng → hộp nói bằng lời, không hiện mã, còn nút gỡ (%s)', async (lng, action, yes, reason) => {
    vi.stubGlobal('aidev', { window: { focusMain: vi.fn(), onNavigate: () => () => undefined } });
    const env = await setup('overview', refusing({ code: 'audit_unavailable' }), lng, {}, { kind: 'project', projectId: WEB });
    await env.openScreen(/^(Projects|プロジェクト)/);
    await env.user.click(await screen.findByRole('button', { name: action }));
    const dialog = within(screen.getByRole('group', { name: action }));
    await env.user.click(dialog.getByRole('button', { name: yes }));
    expect((await dialog.findByRole('alert')).textContent).toBe(reason);
    expect(dialog.getByRole('button', { name: yes })).toBeTruthy();
  });
});
