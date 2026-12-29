// @vitest-environment jsdom
// T-15-17: màn Memory tối thiểu Phase 2 (F15 R55 phần Phase 2, R18) trong khung F16 thật với engine giả — project của màn
// (AC-16-03), danh sách + bộ lọc, chi tiết mục, mục sai định dạng (AC-15-04 phần UI), nội dung đã che (AC-15-20 phần UI).
import { ApiFailure, apiError, type ApiParsedInput, type AppSettings } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine, type FakeHandlers } from '../src/dev/fake-engine.ts';
import { createFakeMemory, defaultFakeMemoryStores, fakeMemoryUnit, type FakeMemoryOptions } from '../src/screens/memory/fake.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeSettings, defaultFakeSettings } from '../src/screens/settings/fake.ts';
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

const { webShop: WEB, api: API } = FAKE_PROJECT_IDS;
type ListInput = ApiParsedInput<'memory.list'>;
/** Token giả đúng dạng PAT của GitHub (bộ che của contracts nhận ra), không phải khoá thật. */
const TOKEN = `ghp_${'A1b2C3d4'.repeat(5)}`;

beforeAll(installDomStubs);
afterEach(cleanup);

async function open(opts: { lng?: 'vi' | 'ja'; memory?: FakeMemoryOptions; ui?: Partial<AppSettings['ui']>; over?: FakeHandlers } = {}) {
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'memory', selectedProjectId: WEB, ...opts.ui } });
  const engine = createFakeEngine({ handlers: { ...createFakeProjects().handlers, ...settings.handlers, ...createFakeMemory(opts.memory).handlers, ...opts.over } });
  await renderShellApp(opts.lng ?? 'vi', { engine });
  const user = userEvent.setup();
  const lists = () => engine.calls.filter((c) => c.name === 'memory.list').map((c) => c.input as ListInput);
  const list = () => screen.findByRole('list', { name: 'Mục memory' }, { timeout: 5000 });
  return {
    engine,
    user,
    lists,
    list,
    lastFilter: () => lists().at(-1)?.filter,
    titles: async () => within(await list()).getAllByRole('button').map((b) => b.querySelector('.mm-item-title bdi')?.textContent),
    openFilters: () => user.click(screen.getByRole('button', { name: 'Lọc' })),
    select: (name: string, value: string) => user.selectOptions(screen.getByRole('combobox', { name }), value),
  };
}

describe('màn Memory (T-15-17)', () => {
  it('AC-16-03: màn theo project đang chọn (web-shop) → đọc kho web-shop; đổi project ở màn không đổi thanh trạng thái', async () => {
    const t = await open();
    expect(await t.titles()).toEqual(['Lỗi API trả {code, message}', 'Xác thực (MOC)', 'Refresh token phải đi qua TokenService', 'Giỏ hàng lưu ở localStorage', 'Chạy test nhanh']);
    expect(t.lists()[0]).toMatchObject({ projectId: WEB, limit: 100 });
    expect(t.lists()[0]?.filter).toBeUndefined();
    await t.select('Project của màn này', API);
    expect(await screen.findByText('Project chưa có kho memory (.aidev/memory) ở commit cấu hình.')).toBeTruthy();
    expect(await screen.findByText('Không có mục nào khớp bộ lọc.')).toBeTruthy();
    expect(t.lists().at(-1)).toMatchObject({ projectId: API });
    expect(screen.getByRole('contentinfo').textContent).toContain('web-shop');
  });

  it('AC-16-03: project riêng đã lưu ở ui.memory.projectId (vd. mở từ tab Memory của project) → màn đọc project đó, không theo project đang chọn', async () => {
    const t = await open({ ui: { memory: { projectId: API } } });
    expect(await screen.findByText('Project chưa có kho memory (.aidev/memory) ở commit cấu hình.', {}, { timeout: 5000 })).toBeTruthy();
    await waitFor(() => expect(t.lists().at(-1)).toMatchObject({ projectId: API }));
    expect(t.lists().some((i) => i.projectId === WEB)).toBe(false);
    expect(screen.getByRole('contentinfo').textContent).toContain('web-shop');
  });

  it('AC-15-04 (UI): mục sai định dạng không có trong danh sách; lỗi kho là một dòng, "Xem chi tiết" nêu file, mục, trường, lỗi; cảnh báo chỉ đếm', async () => {
    const t = await open();
    const lint = await screen.findByRole('region', { name: '1 lỗi trong kho memory' }, { timeout: 5000 });
    // Đóng sẵn: chỉ số lỗi và nút.
    const more = within(lint).getByRole('button', { name: 'Xem chi tiết' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(within(lint).queryByRole('listitem')).toBeNull();
    await t.user.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const issue = within(lint).getByRole('listitem');
    expect(issue.textContent).toContain('.aidev/memory/cache-ttl.md');
    expect(issue.textContent).toContain('Sai định dạng');
    expect(issue.textContent).toContain('Mục cache-ttl · Trường summary');
    expect(issue.textContent).toContain('Phải nằm trên một dòng');
    expect(lint.textContent).toContain('Mục sai định dạng không được đưa vào agent; session vẫn chạy.');
    expect(lint.textContent).toContain('1 cảnh báo khác');
    expect(within(lint).queryByText(/Mồ côi/)).toBeNull();
    expect(screen.queryByRole('button', { name: /cache-ttl/ })).toBeNull();
    await t.user.click(more);
    expect(within(lint).queryByRole('listitem')).toBeNull();
  });

  it('AC-15-04 (UI): kho không lỗi → báo số mục; lỗi đọc lint → báo mã và Thử lại', async () => {
    const stores = defaultFakeMemoryStores();
    const web = stores[WEB];
    if (web) web.issues = [];
    await open({ memory: { stores } });
    expect(await screen.findByText('Kho memory không có lỗi (4 mục).', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Xem chi tiết' })).toBeNull();
    cleanup();
    let fail = true;
    const lint = createFakeMemory().handlers['memory.lint'];
    const t = await open({
      over: {
        'memory.lint': (i) => {
          if (fail) throw new ApiFailure(apiError('internal', 'x', { reason: 'memory_unreadable' }));
          return lint(i);
        },
      },
    });
    expect(await screen.findByText(/Không kiểm được kho memory \(internal\)/, {}, { timeout: 5000 })).toBeTruthy();
    fail = false;
    await t.user.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByRole('region', { name: '1 lỗi trong kho memory' })).toBeTruthy();
  });

  it('AC-15-20 (UI): mục chứa ghp_… → danh sách và chi tiết hiện bản đã che, không có chuỗi thô ở đâu trên màn', async () => {
    for (const raw of [false, true]) {
      const stores = defaultFakeMemoryStores();
      stores[WEB]?.units.push(
        fakeMemoryUnit('ci-token', { kind: 'pitfall', title: `Token CI ${TOKEN}`, summary: `Đừng commit ${TOKEN}`, body: `export GH_TOKEN=${TOKEN}\nDùng secret của CI.`, tags: ['ci'], paths: ['.github/**'] }),
      );
      stores[WEB]?.issues.push({ severity: 'error', code: 'invalid_format', file: '.aidev/memory/leak.md', unitId: null, field: 'title', message: `Giá trị lạ ${TOKEN}` });
      const t = await open({ memory: { stores, raw } });
      const row = within(await t.list()).getByRole('button', { name: /Token CI/ });
      expect(row.textContent).toContain('Token CI [REDACTED]');
      expect(row.textContent).toContain('Đừng commit [REDACTED]');
      await t.user.click(row);
      const detail = await screen.findByRole('article', { name: 'Token CI [REDACTED]' });
      expect(within(detail).getByLabelText('Nội dung').textContent).toBe('export GH_TOKEN=[REDACTED]\nDùng secret của CI.');
      expect(document.body.textContent).toContain('Giá trị lạ [REDACTED]');
      expect(document.body.textContent).not.toContain(TOKEN);
      expect(document.body.textContent).not.toContain('A1b2C3d4A1b2');
      cleanup();
    }
  });

  it('F15 R55: lọc theo loại, trạng thái, cần xác minh, tag, đường dẫn → gửi engine đúng bộ lọc; Xoá bộ lọc về rỗng', async () => {
    const t = await open();
    await t.list();
    await t.openFilters();
    await t.select('Loại', 'pitfall');
    await waitFor(() => expect(t.lastFilter()).toEqual({ type: 'pitfall' }));
    await waitFor(async () => expect(await t.titles()).toEqual(['Refresh token phải đi qua TokenService']));
    await t.select('Loại', '');
    await t.select('Trạng thái', 'superseded');
    await waitFor(() => expect(t.lastFilter()).toEqual({ status: 'superseded' }));
    await waitFor(async () => expect(await t.titles()).toEqual(['Giỏ hàng lưu ở localStorage']));
    await t.select('Trạng thái', '');
    await t.select('Cần xác minh', 'yes');
    await waitFor(() => expect(t.lastFilter()).toEqual({ needsVerify: true }));
    await waitFor(async () => expect(within(await t.list()).getAllByRole('button')).toHaveLength(1));
    const row = within(await t.list()).getByRole('button');
    expect(row.textContent).toContain('⚠ Cần xác minh');
    expect(row.textContent).toContain('Lý do: src/api/errors.ts đã bị xoá ở commit base');
    await t.select('Cần xác minh', 'no');
    await waitFor(() => expect(t.lastFilter()).toEqual({ needsVerify: false }));
    await t.select('Cần xác minh', 'any');
    await t.user.type(screen.getByRole('textbox', { name: 'Tag' }), ' Auth ');
    await waitFor(() => expect(t.lastFilter()).toEqual({ tag: 'Auth' }));
    await waitFor(async () => expect(await t.titles()).toEqual(['Xác thực (MOC)', 'Refresh token phải đi qua TokenService']));
    await t.user.type(screen.getByRole('textbox', { name: 'Đường dẫn' }), 'src/auth/**');
    await waitFor(() => expect(t.lastFilter()).toEqual({ tag: 'Auth', path: 'src/auth/**' }));
    // Gõ từng ký tự nhưng chỉ hỏi engine sau khi ngừng gõ.
    expect(t.lists().filter((i) => i.filter?.path !== undefined)).toHaveLength(1);
    await t.user.click(screen.getByRole('button', { name: 'Xoá bộ lọc' }));
    await waitFor(() => expect(t.lastFilter()).toBeUndefined());
    expect(screen.queryByRole('button', { name: 'Xoá bộ lọc' })).toBeNull();
  });

  it('F15 R55: ô tag và nút "Lọc" luôn hiện; bộ lọc còn lại nằm trong nút, đóng lại vẫn lọc và nút hiện số đang đặt (không tính tag)', async () => {
    const t = await open();
    await t.list();
    const btn = () => screen.getByRole('button', { name: /^Lọc/ });
    expect(btn().getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('textbox', { name: 'Tag' })).toBeTruthy();
    for (const name of ['Loại', 'Trạng thái', 'Cần xác minh']) expect(screen.queryByRole('combobox', { name })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Đường dẫn' })).toBeNull();
    await t.openFilters();
    await t.user.type(screen.getByRole('textbox', { name: 'Tag' }), 'auth');
    expect(btn().textContent).toBe('Lọc');
    await t.select('Loại', 'pitfall');
    await t.select('Trạng thái', 'active');
    await t.select('Cần xác minh', 'no');
    expect(btn().textContent).toBe('Lọc (3)');
    await t.user.type(screen.getByRole('textbox', { name: 'Đường dẫn' }), 'src/**');
    expect(btn().textContent).toBe('Lọc (4)');
    await t.user.click(btn());
    expect(screen.queryByRole('combobox', { name: 'Loại' })).toBeNull();
    await waitFor(() => expect(t.lastFilter()).toEqual({ type: 'pitfall', status: 'active', needsVerify: false, tag: 'auth', path: 'src/**' }));
    await t.user.click(screen.getByRole('button', { name: 'Xoá bộ lọc' }));
    expect(btn().textContent).toBe('Lọc');
  });

  it('F15 R55: đường dẫn quá dài → khung lọc không đóng được, ô lỗi không bị ẩn', async () => {
    const t = await open();
    await t.list();
    await t.openFilters();
    await t.user.click(screen.getByRole('textbox', { name: 'Đường dẫn' }));
    await t.user.paste('x'.repeat(501));
    await t.user.click(screen.getByRole('button', { name: 'Lọc (1)' }));
    expect(screen.getByRole('textbox', { name: 'Đường dẫn' }).getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('Tối đa 500 ký tự.');
  });

  it('F15 R55: ô chữ dài quá contract → báo ở ô, không gọi engine với bộ lọc sai', async () => {
    const t = await open();
    await t.list();
    const before = t.lists().length;
    const tag = screen.getByRole('textbox', { name: 'Tag' });
    await t.user.click(tag);
    await t.user.paste('x'.repeat(101));
    expect((await screen.findByRole('alert')).textContent).toBe('Tối đa 100 ký tự.');
    expect(tag.getAttribute('aria-invalid')).toBe('true');
    // Bộ lọc áp sau khi ngừng gõ (`FILTER_DEBOUNCE_MS`): danh sách biến mất là lúc bộ lọc sai đã áp.
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Mục memory' })).toBeNull(), { timeout: 5000 });
    expect(t.lists()).toHaveLength(before);
  });

  it('F15 R55: chi tiết mục — thân, áp dụng cho, tag, liên kết, backlink, nguồn, số lần dùng; bấm liên kết mở mục kia', async () => {
    const t = await open();
    const row = within(await t.list()).getByRole('button', { name: /Refresh token/ });
    expect(screen.getByText('Chọn một mục ở danh sách bên trái để xem chi tiết.')).toBeTruthy();
    expect(row.textContent).toContain('pitfall · Nhóm · 30 ngày: chèn 12 · đọc 5');
    expect(row.textContent).toContain('#auth#token');
    await t.user.click(row);
    expect(row.getAttribute('aria-current')).toBe('true');
    const detail = await screen.findByRole('article', { name: 'Refresh token phải đi qua TokenService' });
    expect(detail.textContent).toContain('auth-refresh-race · pitfall · Nhóm · Đang dùng');
    expect(within(detail).getByLabelText('Nội dung').textContent).toBe('Luôn gọi TokenService.refresh(); không gọi fetch tới /oauth/refresh.\nXem [[auth-moc]].');
    const fact = (term: string) => within(detail).getByText(term, { selector: 'dt' }).nextElementSibling?.textContent;
    expect(fact('Áp dụng cho')).toBe('src/auth/**');
    expect(fact('Tag')).toBe('authtoken');
    expect(fact('Nguồn')).toBe('PR #812 · 3f2a1c9');
    expect(fact('File')).toBe('.aidev/memory/auth-refresh-race.md');
    expect(fact('Dùng trên máy này')).toBe('30 ngày: chèn 12 · đọc 5');
    expect(fact('Liên kết')).toBe('auth-moc');
    expect(fact('Được liên kết từ')).toBe('auth-moc');
    await t.user.click(within(detail).getAllByRole('button', { name: 'auth-moc' })[0] as HTMLElement);
    const moc = await screen.findByRole('article', { name: 'Xác thực (MOC)' });
    expect(moc.textContent).toContain('auth-moc · moc · Nhóm · Đang dùng');
    expect(within(await t.list()).getByRole('button', { name: /Xác thực/ }).getAttribute('aria-current')).toBe('true');
  });

  it('F16 R31: nội dung mục và thông tin mục là hai khối cạnh nhau; mục không có nội dung → chỉ khối thông tin', async () => {
    const units = [fakeMemoryUnit('day-du', { title: 'Đầy đủ', summary: 'Tóm tắt', body: 'Thân' }), fakeMemoryUnit('trong', { title: 'Trống' })];
    const t = await open({ memory: { stores: { [WEB]: { ...defaultFakeMemoryStores()[WEB], units } as never } } });
    const blocks = () => [...(document.querySelector('.mm-cols')?.children ?? [])].map((e) => e.className);
    await t.user.click(within(await t.list()).getByRole('button', { name: /Đầy đủ/ }));
    await screen.findByRole('article', { name: 'Đầy đủ' });
    expect(blocks()).toEqual(['mm-content', 'mm-facts']);
    expect(document.querySelector('.mm-content')?.textContent).toBe('Tóm tắtThân');
    await t.user.click(within(await t.list()).getByRole('button', { name: /Trống/ }));
    await screen.findByRole('article', { name: 'Trống' });
    expect(blocks()).toEqual(['mm-facts']);
  });

  it('F15 R42: mục cần xác minh → chi tiết có nhãn kèm lý do; mục đã thay thế có nhãn trạng thái ở danh sách', async () => {
    const t = await open();
    const list = await t.list();
    expect(within(list).getByRole('button', { name: /Giỏ hàng/ }).textContent).toContain('Đã thay thế');
    await t.user.click(within(list).getByRole('button', { name: /Lỗi API/ }));
    const detail = await screen.findByRole('article', { name: 'Lỗi API trả {code, message}' });
    expect(within(detail).getByRole('note').textContent).toBe('⚠ Cần xác minh: src/api/errors.ts đã bị xoá ở commit base');
  });

  it('INV-11: danh sách theo trang — "Tải thêm" gửi cursor của trang trước và nối thêm mục', async () => {
    const stores = { [WEB]: { units: Array.from({ length: 130 }, (_, n) => fakeMemoryUnit(`entry-${String(n).padStart(3, '0')}`)), issues: [] } };
    const t = await open({ memory: { stores } });
    const list = await t.list();
    expect(within(list).getAllByRole('button')).toHaveLength(100);
    await t.user.click(screen.getByRole('button', { name: 'Tải thêm' }));
    await waitFor(() => expect(within(list).getAllByRole('button')).toHaveLength(130));
    expect(t.lists().at(-1)?.cursor).toBe('0entry-099');
    expect(screen.queryByRole('button', { name: 'Tải thêm' })).toBeNull();
  });

  it('lỗi đọc danh sách → báo mã, Thử lại đọc lại; lỗi mở một mục → báo trong khung chi tiết', async () => {
    let fail = true;
    const memory = createFakeMemory();
    const t = await open({
      over: {
        'memory.list': (i) => {
          if (fail) throw new ApiFailure(apiError('not_found', 'x', { reason: 'config_commit_not_found' }));
          return memory.handlers['memory.list'](i);
        },
        'memory.get': () => {
          throw new ApiFailure(apiError('not_found', 'x', { reason: 'memory_not_found' }));
        },
      },
    });
    expect(await screen.findByText(/Không tải được danh sách mục \(not_found\)/, {}, { timeout: 5000 })).toBeTruthy();
    fail = false;
    await t.user.click(screen.getAllByRole('button', { name: 'Thử lại' })[0] as HTMLElement);
    await t.user.click(within(await t.list()).getByRole('button', { name: /Refresh token/ }));
    expect(await screen.findByText(/Không tải được mục này \(not_found\)/)).toBeTruthy();
  });

  it('NFR-10: tiếng Nhật — nhãn bộ lọc, trạng thái, khung lỗi', async () => {
    const t = await open({ lng: 'ja' });
    expect(await screen.findByRole('region', { name: 'メモリストアのエラー 1 件' }, { timeout: 5000 })).toBeTruthy();
    const list = await screen.findByRole('list', { name: 'メモリ項目' });
    expect(within(list).getByRole('button', { name: /Giỏ hàng/ }).textContent).toContain('置き換え済み');
    await t.user.click(screen.getByRole('button', { name: '絞り込み' }));
    expect(screen.getByRole('combobox', { name: '要確認' })).toBeTruthy();
    await t.user.click(screen.getByRole('button', { name: '詳細を表示' }));
    expect(screen.getByText('形式エラー')).toBeTruthy();
  });
});
